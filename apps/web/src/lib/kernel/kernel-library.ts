import { KERNEL_FOLDERS, KERNEL_KEPT_FOLDER, KERNEL_KEPT_MIME_TYPE, readKernelKept, type KernelKeptReading } from '@meeshy/shared/types/kernel-kept';

import { withKey } from './kernel-code-door';
import type { KernelDepositRing } from './kernel-deposit-ring';
import { cipherSize, MAX_PLAIN_SIZE, openManifest, openManifestText, openPart, partCount, sealManifest, sealPart, unwrapItemKey, wrapItemKey } from './kernel-crypto';
import { wipe, type Bytes } from './bytes';
import { manifestOf, type KernelIncoming } from './kernel-incoming';
import { isSameLink, linkOf, type KernelLinkTarget } from './kernel-kept';
import { KernelLeftDuringOperation, KernelMessageRefused, KernelTooLarge, type KernelProblem } from './kernel-laws';
import { decodeManifest, type KernelManifest } from './kernel-manifest';
import type { KernelService } from './kernel-service';
import type { KernelFolder, KernelItemRow } from './kernel-wire';

/** Un élément déchiffré pour l'affichage : son manifeste, jamais son contenu. */
export type KernelEntry = { readonly id: string; readonly category: KernelFolder; readonly createdAt: number; readonly row: KernelItemRow; readonly manifest: KernelManifest; /** Un élément gardé (#26055), lu par le contrat commun. */ readonly kept?: KernelKeptReading };

export type KernelEntries = Readonly<Partial<Record<KernelFolder, readonly KernelEntry[]>>>;
export type KernelLibraryState = {
  readonly entries: KernelEntries;
  readonly listing: readonly KernelFolder[];
  /** Les ajouts sans code qui ne s'ouvrent pas : dits, jamais jetés en silence (#25160). */
  readonly unreadable: Readonly<Partial<Record<KernelFolder, readonly KernelItemRow[]>>>;
  /** Les dossiers dont la dernière lecture a échoué : ni vides, ni en route. */
  readonly failed: Readonly<Partial<Record<KernelFolder, KernelProblem>>>;
};

export const EMPTY_LIBRARY: KernelLibraryState = { entries: {}, listing: [], failed: {}, unreadable: {} };

export type KernelContent = { readonly blob: Blob } | { readonly problem: KernelProblem };
export type KernelAddOutcome = { readonly kept: true; /** Ce lien y était déjà : rien n'a été envoyé. */ readonly already?: true } | { readonly kept: false; readonly problem: KernelProblem };

/** Ce que la bibliothèque demande au coffre : ses clés, sa session, et la loi de l'époque. */
export type KernelLibraryHost = {
  epoch(): number;
  isOpen(): boolean;
  now(): number;
  session(): string;
  categoryKey(category: KernelFolder): Bytes;
  isReadable(category: KernelFolder): boolean;
  /** Le dossier des éléments gardés naît au premier qu'on garde. */
  ensureKept(): Promise<void>;
  servedCount(category: KernelFolder): number | null;
  state(): KernelLibraryState;
  publish(change: (state: KernelLibraryState) => KernelLibraryState): void;
  refresh(): Promise<void>;
  /** Rend ce qu'il faut dire, et referme le coffre si la session n'existe plus. */
  handle(error: unknown): KernelProblem;
  working<T>(work: () => Promise<T>): Promise<T>;
  /** L'ajout sans code ; `null` là où rien ne le porte. */
  readonly deposits: KernelDepositRing | null;
};

/**
 * Le type d'un contenu déchiffré vient de son manifeste, écrit ailleurs : seuls une image, une vidéo ou un son gardent le
 * leur. Une adresse `blob:` a l'origine de l'app, et un document actif (HTML, SVG) s'y exécuterait.
 */
export const shownType = (mimeType: string): string => (/^(?:image|video|audio)\/[\w.+-]+$/i.test(mimeType) && !/xml|svg/i.test(mimeType) ? mimeType : 'application/octet-stream');

/** Au-delà, un dossier n'est plus lu : la mémoire reste bornée. */
const LISTING_CEILING = 2_000;
const READING_WIDTH = 4;

export type KernelProgress = (fraction: number) => void;

/** Quelques tâches à la fois ; la première en échec arrête les suivantes. */
async function pooled(count: number, width: number, task: (index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async (): Promise<void> => {
    try {
      while (next < count) await task(next++);
    } catch (error) {
      next = count;
      throw error;
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, count) }, lane));
}

/** Les photos et vidéos des dossiers lisibles qui héritent du code du Kernel, du plus récent au plus ancien. */
export const recentsOf = (entries: KernelEntries, inherits: (category: KernelFolder) => boolean): readonly KernelEntry[] =>
  (['IMAGE', 'VIDEO'] as const)
    .filter(inherits)
    .flatMap((category) => entries[category] ?? [])
    .toSorted((a, b) => b.createdAt - a.createdAt);

/** Ce qui empêche de tout montrer dans ce qu'on regarde : Récents réunit deux dossiers, l'un peut manquer sans l'autre. */
export const listingProblem = ({ failed }: KernelLibraryState, shown: readonly KernelFolder[]): KernelProblem | null =>
  shown.map((category) => failed[category]).find((problem) => problem !== undefined) ?? null;

/**
 * Les éléments du coffre : lister, ranger, lire, retirer. Toute opération retient l'époque du coffre à son départ :
 * quitter le Kernel pendant qu'elle tourne la rend vaine, et rien de ce qu'elle a lu n'est remis.
 */
export function createKernelLibrary(service: KernelService, host: KernelLibraryHost) {
  let removed: readonly string[] = [];

  const stillInside = (startedAt: number): void => {
    if (host.epoch() !== startedAt) throw new KernelLeftDuringOperation();
  };
  const inside = (startedAt: number, category: KernelFolder): boolean => host.epoch() === startedAt && host.isReadable(category);

  const setListing = (category: KernelFolder, on: boolean): void =>
    host.publish((state) => ({ ...state, listing: [...state.listing.filter((listed) => listed !== category), ...(on ? [category] : [])] }));
  const setEntries = (category: KernelFolder, list: readonly KernelEntry[], gone: readonly string[]): void =>
    host.publish((state) => ({ ...state, entries: { ...state.entries, [category]: list.filter(({ id }) => !gone.includes(id)) } }));

  const setUnreadable = (category: KernelFolder, rows: readonly KernelItemRow[], gone: readonly string[]): void =>
    host.publish((state) => ({ ...state, unreadable: { ...state.unreadable, [category]: rows.filter(({ id }) => !gone.includes(id)) } }));

  const itemKeyOf = (row: KernelItemRow, categoryKey: Bytes): Promise<Bytes> => (host.deposits === null ? unwrapItemKey(row.wrappedDek, categoryKey, row.clientItemId) : host.deposits.itemKey(row, categoryKey));

  const setFailed = (category: KernelFolder, problem: KernelProblem | null): void =>
    host.publish(({ failed: { [category]: _before, ...failed }, ...state }) => ({ ...state, failed: problem === null ? failed : { ...failed, [category]: problem } }));

  const openRow = async (row: KernelItemRow, categoryKey: Bytes): Promise<KernelEntry | null> => {
    try {
      const entry = { id: row.id, category: row.category, createdAt: row.createdAt, row };
      const dek = await itemKeyOf(row, categoryKey);
      if (row.category !== KERNEL_KEPT_FOLDER) return { ...entry, manifest: await withKey(dek, (key) => openManifest(row.encryptedManifest, key)) };
      const json = await withKey(dek, (key) => openManifestText(row.encryptedManifest, key));
      // Déchiffré mais mal formé, il se montre quand même : on doit pouvoir le retirer.
      return { ...entry, manifest: decodeManifest(json) ?? { name: '', mimeType: KERNEL_KEPT_MIME_TYPE, plainSize: 0, addedAtMs: row.createdAt }, kept: readKernelKept(json, row.partCount) };
    } catch {
      return null;
    }
  };

  /** Les copies de messages refusés après coup, sans code, partent avant que le dossier ne se lise (#26565) : elles ne se montrent pas. */
  const withdrawDue = async (startedAt: number, session: string): Promise<void> => {
    const hasWithdrawn = await host.deposits?.withdraw((itemId) => service.deleteItem(itemId, session));
    if (hasWithdrawn === true && host.epoch() === startedAt) await host.refresh();
  };

  const readPages = async (category: KernelFolder, startedAt: number): Promise<void> => {
    const session = host.session();
    if (category === KERNEL_KEPT_FOLDER) await withdrawDue(startedAt, session);
    const removedBefore = removed.length;
    const gone = (): readonly string[] => removed.slice(removedBefore);
    let collected: readonly KernelEntry[] = [];
    let unreadable: readonly KernelItemRow[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<KernelService['items']>> = await service.items(category, cursor, session);
      if (!inside(startedAt, category)) return;
      const rows = page.rows.filter((row) => row.category === category);
      const opened = await withKey(host.categoryKey(category), (key) => Promise.all(rows.map((row) => openRow(row, key))));
      if (!inside(startedAt, category)) return;
      collected = [...collected, ...opened.filter((entry) => entry !== null)];
      unreadable = [...unreadable, ...rows.filter((row, at) => row.isDeposit && opened[at] === null)];
      cursor = page.nextCursor;
      const shown = host.state().entries[category]?.length ?? 0;
      if (shown <= collected.length) setEntries(category, collected, gone());
    } while (cursor !== null && collected.length + unreadable.length < LISTING_CEILING);
    setEntries(category, collected, gone());
    if (unreadable.length > 0 || host.state().unreadable[category] !== undefined) setUnreadable(category, unreadable, gone());
  };

  const loadEntries = async (category: KernelFolder): Promise<void> => {
    const startedAt = host.epoch();
    setListing(category, true);
    setFailed(category, null);
    try {
      await readPages(category, startedAt);
    } catch (error) {
      const problem = host.epoch() === startedAt ? host.handle(error) : null;
      if (problem !== null && inside(startedAt, category)) setFailed(category, problem);
    } finally {
      if (host.epoch() === startedAt) setListing(category, false);
    }
  };

  const sendParts = async (params: { readonly incoming: KernelIncoming; readonly dek: Bytes; readonly itemId: string; readonly session: string; readonly check: () => void; readonly progress: KernelProgress }) => {
    const { incoming, dek, itemId, session, check, progress } = params;
    const total = partCount(incoming.source.size);
    for (let index = 0; index < total; index += 1) {
      check();
      const part = await sealPart(incoming.source, index, dek);
      check();
      await service.uploadPart(itemId, index, part, session);
      progress((index + 1) / total);
    }
    check();
  };

  /**
   * Le portillon se relit juste avant la validation, et quand on apprend que l'élément était déjà gardé (#26055) : le
   * message a pu être supprimé pendant l'envoi. Refusé, il se retire ; seul un élément DÉJÀ gardé qu'on n'a pas pu retirer
   * laisse un nouvel essai.
   */
  const ensureKeepable = async ({ message, validation }: KernelIncoming, item: { readonly id: string; readonly kept: boolean }, session: string): Promise<void> => {
    const reason = message?.recheck() ?? null;
    if (reason === null) return;
    try {
      await service.deleteItem(item.id, session);
      validation.settled();
    } catch (error) {
      if (item.kept) throw error;
    }
    throw new KernelMessageRefused(reason);
  };

  /** Une liste qui ne se lit pas n'empêche jamais de garder. */
  const holds = async (link: KernelLinkTarget): Promise<boolean> => {
    await loadEntries(KERNEL_KEPT_FOLDER);
    return (host.state().entries[KERNEL_KEPT_FOLDER] ?? []).some(({ kept }) => kept !== undefined && isSameLink(link, linkOf(kept)));
  };

  const store = async (incoming: KernelIncoming, dek: Bytes, check: () => void, progress: KernelProgress): Promise<KernelAddOutcome> => {
    const { source, category, clientItemId, provenance, validation, link, message } = incoming;
    if (source.size > MAX_PLAIN_SIZE) throw new KernelTooLarge();
    const refusal = provenance.current().kind === 'none' ? (message?.recheck() ?? null) : null;
    if (refusal !== null) throw new KernelMessageRefused(refusal);
    if (category === KERNEL_KEPT_FOLDER) await host.ensureKept();
    check();
    // Commencé, il est peut-être déjà là : la passerelle le reconnaît à son identifiant, le chercher le trouverait lui-même.
    const isHere = link !== undefined && provenance.current().kind === 'none' && (await holds(link));
    check();
    if (isHere) return { kept: true, already: true };
    const session = host.session();
    const encryptedManifest = await sealManifest(manifestOf(incoming, host.now()), dek);
    check();
    const wrappedDek = await withKey(host.categoryKey(category), (key) => wrapItemKey(dek, key, clientItemId));
    check();
    // Commencé avec le code, il ne se dépose plus : la passerelle garde sa ligne sous cette enveloppe-ci.
    provenance.startsWithCode();
    const created = await service.createItem({ clientItemId, category, encryptedManifest, wrappedDek, cipherSize: cipherSize(source.size), partCount: partCount(source.size) }, session);
    // La passerelle vient de dire où en est l'élément : le doute d'un essai précédent est levé.
    if (!created.kept) {
      validation.settled();
      await sendParts({ incoming, dek, itemId: created.id, session, check, progress });
    }
    await ensureKeepable(incoming, created, session);
    if (!created.kept) {
      validation.sent(created.id);
      await service.commitItem(created.id, session);
    }
    validation.settled();
    return { kept: true };
  };

  const readContent = async (entry: KernelEntry, startedAt: number, progress: KernelProgress, signal?: AbortSignal): Promise<Blob> => {
    const session = host.session();
    const { plainSize, mimeType } = entry.manifest;
    const total = partCount(plainSize);
    const parts: Bytes[] = [];
    let done = 0;
    const dek = await withKey(host.categoryKey(entry.category), (key) => itemKeyOf(entry.row, key));
    try {
      await pooled(total, READING_WIDTH, async (index) => {
        stillInside(startedAt);
        const sealed = await service.downloadPart(entry.id, index, session, signal);
        stillInside(startedAt);
        parts[index] = await openPart(sealed, index, plainSize, dek);
        done += 1;
        progress(done / total);
      });
      stillInside(startedAt);
      return new Blob(parts, { type: shownType(mimeType) });
    } finally {
      wipe(dek, ...parts);
    }
  };

  const removableDeposits = (category: KernelFolder): readonly KernelItemRow[] =>
    (host.state().unreadable[category] ?? []).filter((row) => row.wrappedDek !== '' || row.unreadable || host.deposits?.canJudge(category) === true);

  /** Un autre appareil a gardé quelque chose depuis l'ouverture, quand rien ne l'avait encore été : la clé du dossier se demande avant de le dire vide. */
  const adoptKept = async (): Promise<void> => {
    if (host.isReadable(KERNEL_KEPT_FOLDER) || !host.isOpen() || (host.servedCount(KERNEL_KEPT_FOLDER) ?? 0) === 0) return;
    const startedAt = host.epoch();
    setFailed(KERNEL_KEPT_FOLDER, null);
    const problem = await host.ensureKept().then(() => null, host.handle);
    if (problem !== null && host.epoch() === startedAt) setFailed(KERNEL_KEPT_FOLDER, problem);
  };

  return {
    loadEntries,

    /** Tout ce que le code ouvre se lit : les dossiers jamais lus, ou dont le compte servi a changé. */
    async loadReadable(): Promise<void> {
      await adoptKept();
      const { entries, listing, failed, unreadable } = host.state();
      const stale = KERNEL_FOLDERS.filter((category) => {
        if (!host.isReadable(category) || listing.includes(category)) return false;
        const read = entries[category]?.length;
        const listed = read === undefined ? undefined : read + (unreadable[category]?.length ?? 0);
        const served = host.servedCount(category);
        return listed === undefined || failed[category] !== undefined || (served !== null && served !== listed);
      });
      await Promise.all(stale.map(loadEntries));
    },

    /**
     * « Garder ces octets » : chiffre ici, envoie les parts scellées une à une, valide. Un échec laisse `incoming` intact,
     * et le reprendre ne crée pas de second élément. `signal` l'arrête avant sa validation, comme quitter le Kernel.
     */
    add: (incoming: KernelIncoming, progress: KernelProgress = () => undefined, signal?: AbortSignal): Promise<KernelAddOutcome> =>
      host.working(async () => {
        const startedAt = host.epoch();
        const check = (): void => {
          stillInside(startedAt);
          if (signal?.aborted === true) throw new KernelLeftDuringOperation();
        };
        const dek = incoming.itemKey();
        if (dek === null) return { kept: false, problem: 'generic' };
        const outcome = await withKey(dek, (key) => store(incoming, key, check, progress)).catch(
          (error: unknown): KernelAddOutcome => ({ kept: false, problem: host.epoch() === startedAt ? host.handle(error) : 'locked' }),
        );
        if (!outcome.kept) return outcome;
        incoming.release();
        if (host.epoch() === startedAt && outcome.already !== true) await Promise.all([loadEntries(incoming.category), host.refresh()]);
        return outcome;
      }),

    /** Le contenu en clair, EN MÉMOIRE. Quitter le Kernel pendant la lecture la rend vaine et l'efface. */
    async content(entry: KernelEntry, progress: KernelProgress = () => undefined, signal?: AbortSignal): Promise<KernelContent> {
      const startedAt = host.epoch();
      try {
        const blob = await readContent(entry, startedAt, progress, signal);
        stillInside(startedAt);
        return { blob };
      } catch (error) {
        return { problem: host.epoch() === startedAt ? host.handle(error) : 'locked' };
      }
    },

    remove: (entry: KernelEntry): Promise<KernelProblem | null> =>
      host.working(async () => {
        const startedAt = host.epoch();
        try {
          await service.deleteItem(entry.id, host.session());
        } catch (error) {
          return host.epoch() === startedAt ? host.handle(error) : 'locked';
        }
        if (host.epoch() !== startedAt) return null;
        removed = [...removed, entry.id];
        setEntries(entry.category, host.state().entries[entry.category] ?? [], [entry.id]);
        await host.refresh();
        return null;
      }),

    /** Ceux qu'on peut retirer : ceux dont cet appareil, ou un autre, a pu juger. */
    removableDeposits,

    /** Retire d'un geste les ajouts illisibles d'un dossier. Il se relit d'abord : une conversion a pu les changer de forme. */
    removeUnreadable: (category: KernelFolder): Promise<KernelProblem | null> =>
      host.working(async () => {
        const startedAt = host.epoch();
        const { deposits } = host;
        if (deposits === null) return null;
        try {
          await loadEntries(category);
          stillInside(startedAt);
          const session = host.session();
          const rows = removableDeposits(category);
          for (const row of rows.filter(({ wrappedDek }) => wrappedDek !== '')) {
            await service.deleteItem(row.id, session);
            stillInside(startedAt);
          }
          await deposits.discard(rows.filter(({ wrappedDek }) => wrappedDek === ''), session);
          stillInside(startedAt);
          removed = [...removed, ...rows.map(({ id }) => id)];
          setUnreadable(category, host.state().unreadable[category] ?? [], removed);
          await host.refresh();
          return null;
        } catch (error) {
          return host.epoch() === startedAt ? host.handle(error) : 'locked';
        }
      }),

    forget(): void {
      removed = [];
    },
  };
}

export type KernelLibrary = ReturnType<typeof createKernelLibrary>;
