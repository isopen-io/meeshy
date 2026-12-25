import { withKey } from './kernel-code-door';
import { cipherSize, MAX_PLAIN_SIZE, openManifest, openPart, partCount, sealManifest, sealPart, unwrapItemKey, wrapItemKey } from './kernel-crypto';
import { wipe, type Bytes } from './bytes';
import { manifestOf, type KernelIncoming } from './kernel-incoming';
import { KernelLeftDuringOperation, KernelTooLarge, type KernelProblem } from './kernel-laws';
import type { KernelManifest } from './kernel-manifest';
import type { KernelService } from './kernel-service';
import { KERNEL_FOLDER_ORDER, type KernelCategory, type KernelItemRow } from './kernel-wire';

/** Un élément déchiffré pour l'affichage : son manifeste, jamais son contenu. */
export type KernelEntry = { readonly id: string; readonly category: KernelCategory; readonly createdAt: number; readonly row: KernelItemRow; readonly manifest: KernelManifest };

export type KernelEntries = Readonly<Partial<Record<KernelCategory, readonly KernelEntry[]>>>;
export type KernelLibraryState = {
  readonly entries: KernelEntries;
  readonly listing: readonly KernelCategory[];
  /** Les dossiers dont la dernière lecture a échoué : ni vides, ni en route. */
  readonly failed: Readonly<Partial<Record<KernelCategory, KernelProblem>>>;
};

export const EMPTY_LIBRARY: KernelLibraryState = { entries: {}, listing: [], failed: {} };

export type KernelContent = { readonly blob: Blob } | { readonly problem: KernelProblem };
export type KernelAddOutcome = { readonly kept: true } | { readonly kept: false; readonly problem: KernelProblem };

/** Ce que la bibliothèque demande au coffre : ses clés, sa session, et la loi de l'époque. */
export type KernelLibraryHost = {
  epoch(): number;
  now(): number;
  session(): string;
  categoryKey(category: KernelCategory): Bytes;
  isReadable(category: KernelCategory): boolean;
  servedCount(category: KernelCategory): number | null;
  state(): KernelLibraryState;
  publish(change: (state: KernelLibraryState) => KernelLibraryState): void;
  refresh(): Promise<void>;
  /** Rend ce qu'il faut dire, et referme le coffre si la session n'existe plus. */
  handle(error: unknown): KernelProblem;
  working<T>(work: () => Promise<T>): Promise<T>;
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
export const recentsOf = (entries: KernelEntries, inherits: (category: KernelCategory) => boolean): readonly KernelEntry[] =>
  (['IMAGE', 'VIDEO'] as const)
    .filter(inherits)
    .flatMap((category) => entries[category] ?? [])
    .toSorted((a, b) => b.createdAt - a.createdAt);

/** Ce qui empêche de tout montrer dans ce qu'on regarde : Récents réunit deux dossiers, l'un peut manquer sans l'autre. */
export const listingProblem = ({ failed }: KernelLibraryState, shown: readonly KernelCategory[]): KernelProblem | null =>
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
  const inside = (startedAt: number, category: KernelCategory): boolean => host.epoch() === startedAt && host.isReadable(category);

  const setListing = (category: KernelCategory, on: boolean): void =>
    host.publish((state) => ({ ...state, listing: [...state.listing.filter((listed) => listed !== category), ...(on ? [category] : [])] }));
  const setEntries = (category: KernelCategory, list: readonly KernelEntry[], gone: readonly string[]): void =>
    host.publish((state) => ({ ...state, entries: { ...state.entries, [category]: list.filter(({ id }) => !gone.includes(id)) } }));

  const setFailed = (category: KernelCategory, problem: KernelProblem | null): void =>
    host.publish(({ failed: { [category]: _before, ...failed }, ...state }) => ({ ...state, failed: problem === null ? failed : { ...failed, [category]: problem } }));

  const openRow = async (row: KernelItemRow, categoryKey: Bytes): Promise<KernelEntry | null> => {
    try {
      const manifest = await withKey(await unwrapItemKey(row.wrappedDek, categoryKey, row.clientItemId), (dek) => openManifest(row.encryptedManifest, dek));
      return { id: row.id, category: row.category, createdAt: row.createdAt, row, manifest };
    } catch {
      return null;
    }
  };

  const readPages = async (category: KernelCategory, startedAt: number): Promise<void> => {
    const session = host.session();
    const removedBefore = removed.length;
    const gone = (): readonly string[] => removed.slice(removedBefore);
    let collected: readonly KernelEntry[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<KernelService['items']>> = await service.items(category, cursor, session);
      if (!inside(startedAt, category)) return;
      const opened = await withKey(host.categoryKey(category), (key) => Promise.all(page.rows.filter((row) => row.category === category).map((row) => openRow(row, key))));
      if (!inside(startedAt, category)) return;
      collected = [...collected, ...opened.filter((entry) => entry !== null)];
      cursor = page.nextCursor;
      const shown = host.state().entries[category]?.length ?? 0;
      if (shown <= collected.length) setEntries(category, collected, gone());
    } while (cursor !== null && collected.length < LISTING_CEILING);
    setEntries(category, collected, gone());
  };

  const loadEntries = async (category: KernelCategory): Promise<void> => {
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

  const sendParts = async (params: { readonly incoming: KernelIncoming; readonly dek: Bytes; readonly itemId: string; readonly session: string; readonly startedAt: number; readonly progress: KernelProgress }) => {
    const { incoming, dek, itemId, session, startedAt, progress } = params;
    const total = partCount(incoming.source.size);
    for (let index = 0; index < total; index += 1) {
      stillInside(startedAt);
      const part = await sealPart(incoming.source, index, dek);
      stillInside(startedAt);
      await service.uploadPart(itemId, index, part, session);
      progress((index + 1) / total);
    }
    stillInside(startedAt);
    await service.commitItem(itemId, session);
  };

  const store = async (incoming: KernelIncoming, dek: Bytes, startedAt: number, progress: KernelProgress): Promise<void> => {
    const { source, category, clientItemId } = incoming;
    if (source.size > MAX_PLAIN_SIZE) throw new KernelTooLarge();
    const session = host.session();
    const encryptedManifest = await sealManifest(manifestOf(incoming, host.now()), dek);
    stillInside(startedAt);
    const wrappedDek = await withKey(host.categoryKey(category), (key) => wrapItemKey(dek, key, clientItemId));
    stillInside(startedAt);
    const created = await service.createItem({ clientItemId, category, encryptedManifest, wrappedDek, cipherSize: cipherSize(source.size), partCount: partCount(source.size) }, session);
    if (!created.kept) await sendParts({ incoming, dek, itemId: created.id, session, startedAt, progress });
  };

  const readContent = async (entry: KernelEntry, startedAt: number, progress: KernelProgress, signal?: AbortSignal): Promise<Blob> => {
    const session = host.session();
    const { plainSize, mimeType } = entry.manifest;
    const total = partCount(plainSize);
    const parts: Bytes[] = [];
    let done = 0;
    const dek = await withKey(host.categoryKey(entry.category), (key) => unwrapItemKey(entry.row.wrappedDek, key, entry.row.clientItemId));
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

  return {
    loadEntries,

    /** Tout ce que le code ouvre se lit : les dossiers jamais lus, ou dont le compte servi a changé. */
    async loadReadable(): Promise<void> {
      const { entries, listing, failed } = host.state();
      const stale = KERNEL_FOLDER_ORDER.filter((category) => {
        if (!host.isReadable(category) || listing.includes(category)) return false;
        const listed = entries[category]?.length;
        const served = host.servedCount(category);
        return listed === undefined || failed[category] !== undefined || (served !== null && served !== listed);
      });
      await Promise.all(stale.map(loadEntries));
    },

    /**
     * « Garder ces octets » : chiffre ici, envoie les parts scellées une à une, valide. Un échec laisse `incoming` intact,
     * et le reprendre ne crée pas de second élément.
     */
    add: (incoming: KernelIncoming, progress: KernelProgress = () => undefined): Promise<KernelAddOutcome> =>
      host.working(async () => {
        const startedAt = host.epoch();
        const dek = incoming.itemKey();
        if (dek === null) return { kept: false, problem: 'generic' };
        try {
          await withKey(dek, (key) => store(incoming, key, startedAt, progress));
        } catch (error) {
          return { kept: false, problem: host.epoch() === startedAt ? host.handle(error) : 'locked' };
        }
        incoming.release();
        if (host.epoch() === startedAt) await Promise.all([loadEntries(incoming.category), host.refresh()]);
        return { kept: true };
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

    forget(): void {
      removed = [];
    },
  };
}

export type KernelLibrary = ReturnType<typeof createKernelLibrary>;
