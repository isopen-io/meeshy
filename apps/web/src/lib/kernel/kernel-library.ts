import { isKernelKeptFolder, KERNEL_KEPT_FOLDER, KERNEL_KEPT_FOLDERS, KERNEL_KEPT_MIME_TYPE, readKernelKept, type KernelKeptReading } from '@meeshy/shared/types/kernel-kept';
import { kernelContentDigest, kernelPartDigest } from '@meeshy/shared/types/kernel-object';

import type { KernelApartProblems } from './kernel-apart';
import { withKey } from './kernel-code-door';
import type { KernelDepositRing } from './kernel-deposit-ring';
import { DEPOSIT_BATCH } from './kernel-deposit-service';
import { cipherSize, KernelCryptoError, MAX_PLAIN_SIZE, openManifestText, openPart, partCount, readPart, sealManifest, sealPlainPart, unwrapItemKey, wrapItemKey } from './kernel-crypto';
import { wipe, type Bytes } from './bytes';
import { contentDigestOf, isHeld, type KernelIncoming } from './kernel-incoming';
import { KernelFileChanged, KernelLeftDuringOperation, KernelMessageRefused, KernelTooLarge, type KernelProblem } from './kernel-laws';
import { identified, type KernelEdge, type KernelIdentified, type KernelLookup } from './kernel-lookup';
import { decodeManifest, type KernelManifest } from './kernel-manifest';
import type { KernelService } from './kernel-service';
import { KERNEL_FOLDER_ORDER, type KernelFolder, type KernelItemRow } from './kernel-wire';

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
export type KernelAddOutcome = { readonly kept: true; /** Le même objet y était déjà : rien n'a été envoyé. */ readonly already?: true } | { readonly kept: false; readonly problem: KernelProblem };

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
  /** Entre le dossier commun et ceux à code propre, chacun se range à sa place (#26896) ; rend ce qui l'a empêché. */
  settleApart(): Promise<KernelApartProblems>;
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

type OpenedRow = { readonly entry: KernelEntry; readonly json: string };
/** Un ajout en route. `check` lève dès qu'on est sorti du Kernel ou que l'élément est écarté. */
type Adding = { readonly startedAt: number; readonly signal: AbortSignal | undefined; readonly check: () => void; readonly progress: KernelProgress };
/** Ce que la recherche a lu. `twin` : la ligne qui tient déjà ce même objet. `isListed` : le dossier s'est lu en entier, et sa propre ligne n'y est pas. */
type Sought = Pick<KernelIdentified, 'manifest' | 'contentDigest'> & { readonly isListed: boolean; readonly twin: string | null };
/** Une recherche dans un dossier : elle en voit toutes les lignes, jusqu'à ce que `signal` l'arrête. */
type Searching = { readonly see: KernelLookup['see']; /** Une page de lignes, celles qui ne s'ouvrent pas comprises. */ readonly page: (rows: readonly KernelItemRow[]) => void; readonly signal: AbortSignal | undefined };
/**
 * Un dossier lu en entier par un lot (#26631) : ses éléments suivants y cherchent sans le relire, tant que la passerelle y
 * compte autant de lignes. Une ligne lue ne prouve toujours rien : son contenu se rouvre avant de se dire « déjà ».
 */
type LotReading = { readonly startedAt: number; readonly lines: readonly OpenedRow[]; readonly count: number };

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
  /** Leur retrait est parti, qu'il ait abouti ou non : ces lignes ne prouvent plus rien. */
  let doomed: readonly string[] = [];
  /** Ceux qui ont changé de dossier : une lecture commencée avant ne les rend pas à l'ancien. */
  let relocations: readonly { readonly id: string; readonly to: KernelFolder }[] = [];
  /** Ce que le lot en cours a lu, déchiffré. Tenu ICI seulement : rien n'en survit à la sortie, ni à la fermeture du dossier. */
  let lotRead: { readonly lot: symbol; readonly folders: ReadonlyMap<KernelFolder, LotReading> } | null = null;

  const stillInside = (startedAt: number): void => {
    if (host.epoch() !== startedAt) throw new KernelLeftDuringOperation();
  };
  const inside = (startedAt: number, category: KernelFolder): boolean => host.epoch() === startedAt && host.isReadable(category);

  const readingOf = (lot: symbol | undefined, category: KernelFolder): LotReading | null => {
    const reading = lot !== undefined && lotRead?.lot === lot ? lotRead.folders.get(category) : undefined;
    return reading !== undefined && inside(reading.startedAt, category) ? reading : null;
  };
  /** `null` : ce qui a été lu de ce dossier ne vaut plus, il se relira. */
  const keepReading = (lot: symbol | undefined, category: KernelFolder, reading: LotReading | null): void => {
    if (lot === undefined) return;
    const others = [...(lotRead?.lot === lot ? lotRead.folders : [])].filter(([folder]) => folder !== category);
    const isKept = reading !== null && inside(reading.startedAt, category) && reading.count <= LISTING_CEILING;
    lotRead = { lot, folders: new Map(isKept ? [...others, [category, reading]] : others) };
  };
  /** Ce que ce lot a lu compte-t-il encore toutes les lignes servies ? Un état périmé se redemande : c'est moins qu'un dossier. */
  const isCurrent = async (category: KernelFolder, reading: LotReading): Promise<boolean> => {
    if (reading.count !== host.servedCount(category)) await host.refresh();
    return reading.count === host.servedCount(category) && inside(reading.startedAt, category);
  };

  const setListing = (category: KernelFolder, on: boolean): void =>
    host.publish((state) => ({ ...state, listing: [...state.listing.filter((listed) => listed !== category), ...(on ? [category] : [])] }));
  const setEntries = (category: KernelFolder, list: readonly KernelEntry[], gone: readonly string[]): void =>
    host.publish((state) => ({ ...state, entries: { ...state.entries, [category]: list.filter(({ id }) => !gone.includes(id)) } }));

  const setUnreadable = (category: KernelFolder, rows: readonly KernelItemRow[], gone: readonly string[]): void =>
    host.publish((state) => ({ ...state, unreadable: { ...state.unreadable, [category]: rows.filter(({ id }) => !gone.includes(id)) } }));

  const itemKeyOf = (row: KernelItemRow, categoryKey: Bytes): Promise<Bytes> => (host.deposits === null ? unwrapItemKey(row.wrappedDek, categoryKey, row.clientItemId) : host.deposits.itemKey(row, categoryKey));

  const setFailed = (category: KernelFolder, problem: KernelProblem | null): void =>
    host.publish(({ failed: { [category]: _before, ...failed }, ...state }) => ({ ...state, failed: problem === null ? failed : { ...failed, [category]: problem } }));

  /** Déchiffré, mais pas de l'UTF-8 : un texte vide, donc aucun manifeste. */
  const manifestTextOf = (row: KernelItemRow, key: Bytes): Promise<string> =>
    openManifestText(row.encryptedManifest, key).catch((error: unknown) => (error instanceof KernelCryptoError ? Promise.reject(error) : ''));

  const namelessAt = ({ createdAt }: KernelItemRow): KernelManifest => ({ name: '', mimeType: KERNEL_KEPT_MIME_TYPE, plainSize: 0, addedAtMs: createdAt });

  const openRow = async (row: KernelItemRow, categoryKey: Bytes): Promise<OpenedRow | null> => {
    try {
      const listed = { id: row.id, category: row.category, createdAt: row.createdAt, row };
      const json = await withKey(await itemKeyOf(row, categoryKey), (key) => manifestTextOf(row, key));
      const manifest = decodeManifest(json);
      if (!isKernelKeptFolder(row.category)) return manifest === null ? null : { json, entry: { ...listed, manifest } };
      // Déchiffré mais mal formé, il se montre quand même : on doit pouvoir le retirer.
      return { json, entry: { ...listed, manifest: manifest ?? namelessAt(row), kept: readKernelKept(json, row.partCount) } };
    } catch {
      // Un ajout sans code illisible a sa propre ligne ; un élément gardé qui ne s'ouvre pas se montre à sa place, pour se retirer.
      if (!isKernelKeptFolder(row.category) || row.isDeposit) return null;
      return { json: '', entry: { id: row.id, category: row.category, createdAt: row.createdAt, row, manifest: namelessAt(row), kept: { state: 'unreadable' } } };
    }
  };

  /** Les copies de messages refusés après coup, sans code, partent avant que le dossier ne se lise (#26565) : elles ne se montrent pas. */
  const withdrawDue = async (startedAt: number, session: string): Promise<void> => {
    const hasWithdrawn = await host.deposits?.withdraw((itemId) => service.deleteItem(itemId, session));
    if (hasWithdrawn === true && host.epoch() === startedAt) await host.refresh();
  };

  /** Une recherche voit toutes les lignes ; l'affichage, lui, garde son plafond. `false` : tout n'a pas été lu. */
  const readPages = async (category: KernelFolder, startedAt: number, search?: Searching): Promise<boolean> => {
    const session = host.session();
    if (category === KERNEL_KEPT_FOLDER) await withdrawDue(startedAt, session);
    const removedBefore = removed.length;
    const relocatedBefore = relocations.length;
    const gone = (): readonly string[] => [...removed.slice(removedBefore), ...relocations.slice(relocatedBefore).filter(({ to }) => to !== category).map(({ id }) => id)];
    let collected: readonly KernelEntry[] = [];
    let unreadable: readonly KernelItemRow[] = [];
    const isFull = (): boolean => collected.length + unreadable.length >= LISTING_CEILING;
    const turned = new Set<string>();
    let isWhole = true;
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<KernelService['items']>> = await service.items(category, cursor, session);
      if (!inside(startedAt, category) || search?.signal?.aborted === true) return false;
      const rows = page.rows.filter((row) => row.category === category);
      const opened = await withKey(host.categoryKey(category), (key) => Promise.all(rows.map((row) => openRow(row, key))));
      if (!inside(startedAt, category)) return false;
      // Une page déjà servie : la suite ne viendra pas.
      isWhole = page.nextCursor === null || !turned.has(page.nextCursor);
      cursor = isWhole ? page.nextCursor : null;
      if (cursor !== null) turned.add(cursor);
      const lines = opened.filter((line) => line !== null);
      search?.page(rows);
      lines.forEach(({ entry, json }) => search?.see(entry, json));
      if (isFull()) continue;
      collected = [...collected, ...lines.map(({ entry }) => entry)];
      unreadable = [...unreadable, ...rows.filter((row, at) => row.isDeposit && opened[at] === null)];
      const shown = host.state().entries[category]?.length ?? 0;
      if (shown <= collected.length) setEntries(category, collected, gone());
    } while (cursor !== null && (search !== undefined || !isFull()));
    setEntries(category, collected, gone());
    if (unreadable.length > 0 || host.state().unreadable[category] !== undefined) setUnreadable(category, unreadable, gone());
    return isWhole;
  };

  /** `false` : la lecture n'est pas allée au bout, rien ne se conclut de ce qu'elle a vu. */
  const loadEntries = async (category: KernelFolder, search?: Searching): Promise<boolean> => {
    const startedAt = host.epoch();
    setListing(category, true);
    setFailed(category, null);
    try {
      return await readPages(category, startedAt, search);
    } catch (error) {
      const problem = host.epoch() === startedAt ? host.handle(error) : null;
      if (problem !== null && inside(startedAt, category)) setFailed(category, problem);
      return false;
    } finally {
      if (host.epoch() === startedAt) setListing(category, false);
    }
  };

  /** Envoie le contenu, part après part, et rend l'empreinte des octets SCELLÉS : le fichier a pu changer depuis sa première lecture. */
  const sendParts = async (params: { readonly source: Blob; readonly dek: Bytes; readonly itemId: string; readonly session: string; readonly check: () => void; readonly progress: KernelProgress }): Promise<string> => {
    const { source, dek, itemId, session, check, progress } = params;
    const total = partCount(source.size);
    const digests: Uint8Array[] = [];
    for (let index = 0; index < total; index += 1) {
      check();
      const plain = await readPart(source, index);
      const part = await kernelPartDigest(plain)
        .then((digest) => {
          digests.push(digest);
          return sealPlainPart(plain, index, source.size, dek);
        })
        .finally(() => wipe(plain));
      check();
      await service.uploadPart(itemId, index, part, session);
      progress((index + 1) / total);
    }
    return kernelContentDigest(digests);
  };

  /**
   * Le portillon se relit juste avant la validation, et quand on apprend que l'élément était déjà gardé (#26055) : le
   * message a pu être supprimé pendant l'envoi. Refusé, il se retire ; seul un élément DÉJÀ gardé qu'on n'a pas pu retirer
   * laisse un nouvel essai.
   */
  const ensureKeepable = async ({ message, provenance }: KernelIncoming, item: { readonly id: string; readonly kept: boolean }, session: string): Promise<void> => {
    const reason = message?.recheck() ?? null;
    if (reason === null) return;
    try {
      await service.deleteItem(item.id, session);
      provenance.settles();
    } catch (error) {
      if (item.kept) throw error;
    }
    throw new KernelMessageRefused(reason);
  };

  /** `edge` : seulement cette part. */
  const readContent = async (entry: KernelEntry, startedAt: number, progress: KernelProgress, signal?: AbortSignal, edge?: KernelEdge): Promise<Blob> => {
    const session = host.session();
    const { plainSize, mimeType } = entry.manifest;
    const count = partCount(plainSize);
    const from = edge === 'last' ? count - 1 : 0;
    const total = edge === undefined ? count : 1;
    const parts: Bytes[] = [];
    let done = 0;
    const dek = await withKey(host.categoryKey(entry.category), (key) => itemKeyOf(entry.row, key));
    try {
      await pooled(total, READING_WIDTH, async (at) => {
        stillInside(startedAt);
        const sealed = await service.downloadPart(entry.id, from + at, session, signal);
        stillInside(startedAt);
        parts[at] = await openPart(sealed, from + at, plainSize, dek);
        done += 1;
        progress(done / total);
      });
      stillInside(startedAt);
      return new Blob(parts, { type: shownType(mimeType) });
    } finally {
      wipe(dek, ...parts);
    }
  };

  /** L'empreinte du contenu d'une ligne, relu, ou d'une seule de ses parts ; `null` s'il ne se lit pas. */
  const digestIn = async (entry: KernelEntry, { startedAt, signal, check }: Adding, edge?: KernelEdge): Promise<string | null> => {
    const digest = await readContent(entry, startedAt, () => undefined, signal, edge).then((content) => contentDigestOf(content, check)).catch(() => null);
    check();
    return digest;
  };

  /** Lit le dossier pour cette recherche, et le retient pour la suite de son lot s'il s'est lu en entier. `isOwn` voit chaque ligne. */
  const readForLot = async (category: KernelFolder, search: KernelLookup, isOwn: (row: KernelItemRow) => void, { startedAt, signal }: Adding, lot: symbol | undefined): Promise<boolean> => {
    const lines: OpenedRow[] = [];
    let count = 0;
    const page: Searching['page'] = (rows) => {
      count += rows.length;
      rows.forEach(isOwn);
    };
    const see: KernelLookup['see'] = (entry, json) => {
      search.see(entry, json);
      if (lot !== undefined && count <= LISTING_CEILING) lines.push({ entry, json });
    };
    const isWhole = await loadEntries(category, { see, page, signal });
    keepReading(lot, category, isWhole ? { startedAt, lines, count } : null);
    return isWhole;
  };

  /** Est-il déjà là ? Il se cherche à chaque essai. Sa propre ligne n'est pas un jumeau : y est-elle, `store` la reprend. */
  const seek = async (incoming: KernelIncoming, adding: Adding, lot: symbol | undefined): Promise<Sought> => {
    const { source, category, clientItemId, provenance, message } = incoming;
    const { startedAt, signal, check } = adding;
    if (source.size > MAX_PLAIN_SIZE) throw new KernelTooLarge();
    // Commencé, il a laissé une ligne à retirer : `ensureKeepable` s'en charge, ou `leaveBegun` s'il est déjà là.
    const refusal = provenance.current().kind === 'none' ? (message?.recheck() ?? null) : null;
    if (refusal !== null) throw new KernelMessageRefused(refusal);
    if (category === KERNEL_KEPT_FOLDER) await host.ensureKept();
    check();
    const { manifest, contentDigest, lookup } = await identified(incoming, host.now(), check);
    const search = lookup((entry, edge) => digestIn(entry, adding, edge));
    if (search === null) return { manifest, contentDigest, isListed: false, twin: null };
    provenance.seeks();
    const wasRead = host.state().entries[category] !== undefined;
    let hasOwn = false;
    const isOwn = (row: KernelItemRow): void => void (hasOwn ||= row.clientItemId === clientItemId);
    const known = readingOf(lot, category);
    const isKnown = known !== null && (await isCurrent(category, known));
    if (isKnown)
      known.lines.forEach(({ entry, json }) => {
        search.see(entry, json);
        isOwn(entry.row);
      });
    const isWhole = isKnown || (await readForLot(category, search, isOwn, adding, lot));
    // Écarté pendant la première lecture du dossier : l'écran, lui, l'attend encore.
    if (signal?.aborted === true && !wasRead && inside(startedAt, category)) void loadEntries(category);
    check();
    const isListed = isWhole && !hasOwn;
    return { manifest, contentDigest, isListed, twin: isListed ? await search.find() : null };
  };

  /** Coupé, il s'est gardé ailleurs depuis : la ligne qu'il avait commencée ne sert plus. Elle s'en va, ou la passerelle la purge. */
  const leaveBegun = async ({ provenance }: KernelIncoming): Promise<void> => {
    const begun = provenance.begunItemId();
    if (begun !== null) await service.deleteItem(begun, host.session()).then(provenance.restarts, () => undefined);
  };

  /** Range l'élément. Rend sa ligne, à montrer ; `null` si le dossier est à relire. */
  const store = async (incoming: KernelIncoming, dek: Bytes, { manifest, contentDigest, isListed }: Sought, { check, progress }: Adding): Promise<KernelItemRow | null> => {
    const { source, category, clientItemId, provenance } = incoming;
    check();
    const session = host.session();
    const encryptedManifest = await sealManifest(manifest, dek);
    check();
    const wrappedDek = await withKey(host.categoryKey(category), (key) => wrapItemKey(dek, key, clientItemId));
    check();
    // Commencé avec le code, il ne se dépose plus : la passerelle garde sa ligne sous cette enveloppe-ci.
    const promised = provenance.startsWithCode(contentDigest);
    const sealed = { clientItemId, category, encryptedManifest, wrappedDek, partCount: partCount(source.size) };
    const created = await service.createItem({ ...sealed, cipherSize: cipherSize(source.size) }, session);
    if (created.kept) {
      await ensureKeepable(incoming, created, session);
      // Déjà validée par un essai dont la réponse s'est perdue : elle ne tient que ce qu'il a scellé.
      if (contentDigest === null || contentDigest !== promised) throw new KernelFileChanged();
    } else {
      // La passerelle vient de dire où en est l'élément : le doute d'un essai précédent est levé.
      provenance.settles();
      provenance.begins(created.id);
      const digest = await sendParts({ source, dek, itemId: created.id, session, check, progress }).catch(async (error: unknown) => {
        // Il ne se reprendra pas : sa ligne ne sert plus.
        if (error instanceof KernelFileChanged) await leaveBegun(incoming);
        throw error;
      });
      check();
      if (promised !== null && digest !== promised) {
        // Le fichier a changé : validée, sa ligne porterait la marque d'un autre contenu. Elle s'en va, et l'essai suivant repart à neuf.
        await service.deleteItem(created.id, session);
        provenance.restarts();
        throw new Error('kernel: the file changed while it was read');
      }
      await ensureKeepable(incoming, created, session);
      provenance.validates({ itemId: created.id, sealed: digest });
      await service.commitItem(created.id, session);
    }
    return isListed && !created.kept ? { ...sealed, id: created.id, createdAt: host.now(), isDeposit: false, depositSeal: null, depositKeyId: null, unreadable: false } : null;
  };

  /**
   * L'élément paraît en tête, sans relire le dossier. Une lecture d'écran plus lente a pu remplacer la liste par celle d'avant
   * les derniers rangés de ce lot : ils y reviennent, à leur place.
   */
  const show = async (row: KernelItemRow, startedAt: number, lot: symbol | undefined): Promise<void> => {
    if (!inside(startedAt, row.category)) return;
    const opened = await withKey(host.categoryKey(row.category), (key) => openRow(row, key));
    if (opened === null || !inside(startedAt, row.category)) return;
    const before = readingOf(lot, row.category);
    if (before !== null) keepReading(lot, row.category, { startedAt, lines: [opened, ...before.lines], count: before.count + 1 });
    const listed = (host.state().entries[row.category] ?? []).filter(({ id }) => id !== row.id);
    const ids = new Set(listed.map(({ id }) => id));
    const missing = (before?.lines ?? []).map(({ entry }) => entry).filter(({ id }) => id !== row.id && !ids.has(id));
    const whole = missing.length === 0 ? listed : [...missing, ...listed].toSorted((a, b) => b.createdAt - a.createdAt);
    setEntries(row.category, [opened.entry, ...whole], removed);
  };

  /** Son dossier relu en entier ne le compte plus : il est parti ailleurs. */
  const isGoneFrom = async ({ id, category }: KernelEntry): Promise<boolean> => {
    let isThere = false;
    const page: Searching['page'] = (rows) => void (isThere ||= rows.some((row) => row.id === id));
    return (await loadEntries(category, { see: () => undefined, page, signal: undefined })) && !isThere;
  };

  const removableDeposits = (category: KernelFolder): readonly KernelItemRow[] =>
    (host.state().unreadable[category] ?? []).filter((row) => row.wrappedDek !== '' || row.unreadable || host.deposits?.canJudge(category) === true);

  /** Ce que les clés tenues À CET INSTANT n'ouvrent toujours pas : une clé a pu se prouver depuis la liste. */
  const stillUnreadable = async (rows: readonly KernelItemRow[], category: KernelFolder, startedAt: number): Promise<readonly KernelItemRow[]> => {
    const opened = await withKey(host.categoryKey(category), (key) => Promise.all(rows.map((row) => openRow(row, key))));
    stillInside(startedAt);
    return rows.filter((_, at) => opened[at] === null);
  };

  /** Chaque ligne est rejugée juste avant de partir. `false` : l'une d'elles s'ouvre maintenant, elle reste. */
  const withdrawUnreadable = async (category: KernelFolder, startedAt: number, deposits: KernelDepositRing): Promise<boolean> => {
    const session = host.session();
    const rows = removableDeposits(category);
    const withdraw = async (some: readonly KernelItemRow[], erase: (gone: readonly KernelItemRow[]) => Promise<void>): Promise<boolean> => {
      const gone = await stillUnreadable(some, category, startedAt);
      if (gone.length === 0) return false;
      await erase(gone);
      stillInside(startedAt);
      removed = [...removed, ...gone.map(({ id }) => id)];
      setUnreadable(category, host.state().unreadable[category] ?? [], removed);
      return gone.length === some.length;
    };
    let isWhole = true;
    for (const row of rows.filter(({ wrappedDek }) => wrappedDek !== '')) isWhole = (await withdraw([row], () => service.deleteItem(row.id, session))) && isWhole;
    const sealed = rows.filter(({ wrappedDek }) => wrappedDek === '');
    for (let at = 0; at < sealed.length; at += DEPOSIT_BATCH) isWhole = (await withdraw(sealed.slice(at, at + DEPOSIT_BATCH), (gone) => deposits.discard(gone, session))) && isWhole;
    return isWhole;
  };

  /** Un autre appareil a gardé quelque chose depuis l'ouverture, quand rien ne l'avait encore été : la clé du dossier se demande avant de le dire vide. */
  const adoptKept = async (): Promise<void> => {
    if (host.isReadable(KERNEL_KEPT_FOLDER) || !host.isOpen() || (host.servedCount(KERNEL_KEPT_FOLDER) ?? 0) === 0) return;
    const startedAt = host.epoch();
    setFailed(KERNEL_KEPT_FOLDER, null);
    const problem = await host.ensureKept().then(() => null, host.handle);
    if (problem !== null && host.epoch() === startedAt) setFailed(KERNEL_KEPT_FOLDER, problem);
  };

  /** Jamais lu, coupé en route, ou son compte servi a changé. */
  const isStale = (category: KernelFolder): boolean => {
    const { entries, failed, unreadable } = host.state();
    const read = entries[category]?.length;
    const served = host.servedCount(category);
    return read === undefined || failed[category] !== undefined || (served !== null && served !== read + (unreadable[category]?.length ?? 0));
  };
  const loadStale = async (folders: readonly KernelFolder[]): Promise<void> => {
    const { listing } = host.state();
    await Promise.all(folders.filter((category) => host.isReadable(category) && !listing.includes(category) && isStale(category)).map((category) => loadEntries(category)));
  };

  const forgetFolders = (closed: readonly KernelFolder[]): void => {
    if (lotRead !== null) lotRead = { ...lotRead, folders: new Map([...lotRead.folders].filter(([folder]) => !closed.includes(folder))) };
  };

  return {
    loadEntries: async (category: KernelFolder): Promise<void> => void (await loadEntries(category)),

    isStale,

    /** Tout ce que les codes donnés ouvrent se lit. Ce qui est gardé change parfois de dossier d'abord ; les médias ne l'attendent pas. */
    async loadReadable(): Promise<void> {
      const startedAt = host.epoch();
      const media = loadStale(KERNEL_FOLDER_ORDER);
      await adoptKept();
      const problems = await host.settleApart();
      await loadStale(KERNEL_KEPT_FOLDERS);
      // Tu, il laisserait croire que tout est là.
      if (host.epoch() === startedAt) problems.forEach((problem, folder) => setFailed(folder, problem));
      await media;
    },

    /**
     * « Garder ces octets » : chiffre ici, envoie les parts scellées une à une, valide. Un échec laisse `incoming` intact,
     * et le reprendre ne crée pas de second élément. `signal` l'arrête avant sa validation, comme quitter le Kernel.
     * `lot` : les éléments gardés d'un même geste, qui se partagent la lecture de leur dossier.
     */
    async add(incoming: KernelIncoming, progress: KernelProgress = () => undefined, signal?: AbortSignal, lot?: symbol): Promise<KernelAddOutcome> {
      const outcome = await host.working(async (): Promise<KernelAddOutcome> => {
        const startedAt = host.epoch();
        const check = (): void => {
          stillInside(startedAt);
          if (signal?.aborted === true) throw new KernelLeftDuringOperation();
        };
        const adding: Adding = { startedAt, signal, check, progress };
        const failed = (error: unknown): KernelProblem => (host.epoch() === startedAt ? host.handle(error) : 'locked');
        if (!isHeld(incoming)) return { kept: false, problem: 'generic' };
        const sought = await seek(incoming, adding, lot).catch(failed);
        if (typeof sought === 'string') return { kept: false, problem: sought };
        const { twin } = sought;
        const isFound = (): boolean => twin !== null && !doomed.includes(twin);
        const left = isFound() ? await leaveBegun(incoming).catch(failed) : null;
        if (typeof left === 'string') return { kept: false, problem: left };
        // Quitté depuis la lecture, le Kernel a pu perdre ce qu'on y a trouvé.
        if (host.epoch() !== startedAt) return { kept: false, problem: 'locked' };
        if (isFound()) {
          const refusal = incoming.message?.recheck() ?? null;
          if (refusal !== null) return { kept: false, problem: `kept:${refusal}` };
          incoming.release();
          return { kept: true, already: true };
        }
        const dek = incoming.itemKey();
        if (dek === null) return { kept: false, problem: 'generic' };
        const { category } = incoming;
        const row = await withKey(dek, (key) => store(incoming, key, sought, adding)).catch(failed);
        // Nul ne sait s'il est dans le dossier, ou sa ligne n'est pas connue : le suivant relit.
        if (row === null || typeof row === 'string') keepReading(lot, category, null);
        if (typeof row === 'string') return { kept: false, problem: row };
        incoming.release();
        if (host.epoch() === startedAt) await Promise.all([row === null ? loadEntries(category) : show(row, startedAt, lot), host.refresh()]);
        return { kept: true };
      });
      // Seulement une fois la réponse rendue : verrouillé pendant que la liste se relit, l'élément est gardé quand même.
      if (outcome.kept) incoming.provenance.settles();
      return outcome;
    },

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
        doomed = [...doomed, entry.id];
        try {
          await service.deleteItem(entry.id, host.session());
        } catch (error) {
          const problem = host.epoch() === startedAt ? host.handle(error) : 'locked';
          const isGone = problem !== 'offline' && host.epoch() === startedAt && (await isGoneFrom(entry));
          if (!isGone) return host.epoch() === startedAt ? problem : 'locked';
        }
        if (host.epoch() !== startedAt) return null;
        removed = [...removed, entry.id];
        setEntries(entry.category, host.state().entries[entry.category] ?? [], [entry.id]);
        await host.refresh();
        return null;
      }),

    /** Ceux qu'on peut retirer : ceux dont cet appareil, ou un autre, a pu juger. */
    removableDeposits,

    /** Retire d'un geste les ajouts illisibles d'un dossier. */
    removeUnreadable: (category: KernelFolder): Promise<KernelProblem | null> =>
      host.working(async () => {
        const startedAt = host.epoch();
        const { deposits } = host;
        if (deposits === null) return null;
        try {
          // Sans cette relecture, rien ne s'efface : une conversion a pu changer ces lignes de forme.
          const isRead = await loadEntries(category);
          stillInside(startedAt);
          if (!isRead) return host.state().failed[category] ?? 'generic';
          const isWhole = await withdrawUnreadable(category, startedAt, deposits);
          if (!isWhole) await loadEntries(category);
          await host.refresh();
          return null;
        } catch (error) {
          return host.epoch() === startedAt ? host.handle(error) : 'locked';
        }
      }),

    /** Un dossier à code propre se referme : ce qu'un lot en a lu part avec sa clé. */
    forgetFolders,

    /** Ces éléments ont changé de dossier (#26896) : l'ancienne liste ne les tient plus, la nouvelle se relira. */
    relocated(ids: readonly string[], to: KernelFolder): void {
      relocations = [...relocations, ...ids.map((id) => ({ id, to }))];
      forgetFolders(KERNEL_KEPT_FOLDERS);
      host.publish((state) => ({ ...state, entries: Object.fromEntries(Object.entries(state.entries).map(([folder, list]) => [folder, folder === to ? list : list.filter(({ id }) => !ids.includes(id))])) }));
    },

    /** Nul ne sait ce que ces dossiers tiennent encore : ils se reliront. */
    unsettled(folders: readonly KernelFolder[]): void {
      forgetFolders(folders);
      host.publish((state) => ({ ...state, entries: Object.fromEntries(Object.entries(state.entries).filter(([folder]) => !folders.some((one) => one === folder))) }));
    },

    forget(): void {
      removed = [];
      relocations = [];
      doomed = [];
      lotRead = null;
    },
  };
}

export type KernelLibrary = ReturnType<typeof createKernelLibrary>;
