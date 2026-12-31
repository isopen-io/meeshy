/**
 * My Kernel — ce que les dossiers d'éléments gardés ajoutent au coffre (#26055, #26896) : leur clé, et
 * une page d'éléments dont le POIDS est borné. Un message gardé porte tout son
 * corps dans son manifeste scellé (1,4 Mo au plus) : cent lignes lues d’un
 * coup en feraient 140.
 */
import { createHash } from 'node:crypto';
import {
  KERNEL_KEPT_FOLDER,
  KERNEL_LIMITS,
  isKernelKeptFolder,
  type KernelFolder,
  type KernelKeptFolder,
} from '@meeshy/shared/types/kernel-kept';
import type { Prisma } from '@meeshy/shared/prisma/client';
import type { KernelPrisma } from './kernel-writes';

export type KernelFolderKey = { readonly folder: KernelKeptFolder; readonly wrappedKey: string };
/** La clé d'un dossier telle qu'elle sort. `mode` : présent sur un dossier à part seulement ; à code propre, sa clé ne sort qu'à SON ouverture. */
export type KernelServedFolderKey = { readonly folder: KernelKeptFolder; readonly wrappedKey: string | null; readonly mode?: 'INHERITED' | 'OWN_CODE'; readonly recoverable?: boolean };

const SEALED_KEY = /^[A-Za-z0-9_-]{80}$/;
/** Une clé de 32 octets scellée (nonce 12 + tag 16), base64url sans bourrage : la seule forme que scellent les clients. Tout le reste se refuse à l'entrée. */
export const isSealedKey = (value: unknown): value is string => typeof value === 'string' && SEALED_KEY.test(value);

const CLIENT_ITEM_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** L'identifiant tiré par l'appareil : un UUID ou une empreinte. Il entre dans les données associées de la clé de l'élément. */
export const isClientItemId = (value: string): boolean => CLIENT_ITEM_ID.test(value);

/** Sept segments de 1 Mio, chacun scellé (nonce 12 + tag 16). */
const SEALED_PART_BYTES = KERNEL_LIMITS.plainPartBytes + 7 * 28;
/** La taille annoncée et le nombre de parts sortent du même calcul chez les clients : une taille sous-déclarée se voit. */
export const partsMatchCipherSize = (partCount: number, cipherSize: number): boolean =>
  Number.isInteger(cipherSize) && cipherSize >= 28 && partCount === Math.ceil(cipherSize / SEALED_PART_BYTES);

/** La clé KEPT d'une requête. `null` : aucune ; `undefined` : mal formée. Un dossier que ce serveur ne connaît pas est ignoré, l'état dit lesquels sont prêts. */
export function readKeptFolderKey(folders: ReadonlyArray<{ folder: string; wrappedKey: string }>): KernelFolderKey | null | undefined {
  const kept = folders.find(({ folder }) => folder === KERNEL_KEPT_FOLDER);
  if (!kept) return null;
  return isSealedKey(kept.wrappedKey) ? { folder: KERNEL_KEPT_FOLDER, wrappedKey: kept.wrappedKey } : undefined;
}

/** La clé qu'un appareil propose pour un dossier d'éléments gardés, à part ou non ; `null` : dossier inconnu ou clé mal formée. */
export const readFolderKey = ({ folder, wrappedKey }: { folder: string; wrappedKey: string }): KernelFolderKey | null =>
  isKernelKeptFolder(folder) && isSealedKey(wrappedKey) ? { folder, wrappedKey } : null;

type KeyRow = { readonly category: string; readonly wrappedKey: string; readonly epoch: number; readonly mode?: string; readonly recoveryKey?: string | null };

/** Les clés de dossier de l'époque en cours : une clé d'un coffre détruit n'ouvre plus rien. */
export const keptFolderKeys = (keys: readonly KeyRow[], epoch: number): KernelServedFolderKey[] =>
  keys.flatMap(({ category, wrappedKey, mode, epoch: born }): KernelServedFolderKey[] => {
    if (!isKernelKeptFolder(category) || born !== epoch) return [];
    if (category === KERNEL_KEPT_FOLDER) return [{ folder: category, wrappedKey }];
    return [mode === 'OWN_CODE' ? { folder: category, mode, wrappedKey: null } : { folder: category, mode: 'INHERITED' as const, wrappedKey }];
  });

/** Ce que l'état dit des dossiers : `KEPT` toujours, un dossier à part seulement s'il existe. */
export const folderStates = (keys: readonly KeyRow[], epoch: number, itemCountOf: (folder: KernelFolder) => number) => {
  const served = keptFolderKeys(keys, epoch);
  const kept = { folder: KERNEL_KEPT_FOLDER, ready: served.some(({ folder }) => folder === KERNEL_KEPT_FOLDER), itemCount: itemCountOf(KERNEL_KEPT_FOLDER) };
  const apart = served.flatMap(({ folder, mode }) => (mode ? [{
    folder, ready: true, itemCount: itemCountOf(folder), mode,
    ...(mode === 'OWN_CODE' ? { recoverable: keys.some((key) => key.category === folder && key.epoch === epoch && Boolean(key.recoveryKey)) } : {}),
  }] : []));
  return [kept, ...apart];
};

const folderKeyId = (place: { vaultId: string; category: string }, epoch: number): string =>
  createHash('sha256').update(`${place.vaultId}:${place.category}:${epoch}`).digest('hex').slice(0, 24);

/**
 * Pose la clé d'un dossier si elle manque et rend TOUJOURS celle qui est en place :
 * l'écraser perdrait tout le dossier. Son `_id` se déduit du coffre, du
 * dossier et de l'époque : MongoDB en garantit l'unicité même là où l'index
 * `[vaultId, category]` n'a pas été posé (#22266). Entre deux appareils, le
 * perdant relit la clé du gagnant.
 */
export async function ensureKeptFolderKey(prisma: KernelPrisma, vault: { vaultId: string; epoch: number }, key: KernelFolderKey): Promise<KernelServedFolderKey> {
  const place = { vaultId: vault.vaultId, category: key.folder };
  const current = async () => keptFolderKeys(await prisma.kernelCategoryKey.findMany({ where: place }), vault.epoch)[0];
  const existing = await current();
  if (existing) return existing;
  await prisma.kernelCategoryKey.deleteMany({ where: { ...place, epoch: { lt: vault.epoch } } });
  try {
    await prisma.kernelCategoryKey.create({ data: { id: folderKeyId(place, vault.epoch), ...place, mode: 'INHERITED', wrappedKey: key.wrappedKey, epoch: vault.epoch } });
    return key.folder === KERNEL_KEPT_FOLDER ? key : { ...key, mode: 'INHERITED' };
  } catch (error) {
    const winner = await current();
    if (winner) return winner;
    throw error;
  }
}

/** Le poids stocké d'un manifeste scellé ; `null` s'il n'est pas du base64url ou dépasse la borne. */
export function sealedManifestBytes(encryptedManifest: string): number | null {
  const bytes = encryptedManifest.length;
  return bytes <= KERNEL_LIMITS.maxSealedManifestBytes && /^[A-Za-z0-9_-]+$/.test(encryptedManifest) ? bytes : null;
}

const MIB = 1024 * 1024;
/**
 * Le poids des manifestes d'une page. Une page de médias ne l'atteint pas avec
 * les vignettes de 256 px des clients livrés : ils la reçoivent entière.
 */
const pageBudget = (folder: KernelFolder): number => (isKernelKeptFolder(folder) ? 2 : 16) * MIB;

const KERNEL_ITEM_SELECT = {
  id: true, clientItemId: true, category: true, cipherSize: true, partCount: true, encryptedManifest: true, wrappedDek: true, createdAt: true,
  state: true, depositSeal: true, depositKeyId: true, depositUnreadableAt: true,
} as const;

/** Les états qu'une lecture peut servir : un client qui ne sait pas lire un dépôt (#25158) n'en reçoit aucun, et ne les compte pas. */
export const readableStates = (deposits: boolean): string[] => (deposits ? ['COMMITTED', 'DEPOSITED'] : ['COMMITTED']);

type ReadRow = Prisma.KernelItemGetPayload<{ select: typeof KERNEL_ITEM_SELECT }>;
type DepositFields = 'state' | 'depositSeal' | 'depositKeyId' | 'depositUnreadableAt';
type ServedItem = Omit<ReadRow, DepositFields | 'wrappedDek'> & {
  readonly wrappedDek?: string;
  readonly origin?: 'deposit';
  readonly depositSeal?: string;
  readonly depositKeyId?: string;
  readonly unreadable?: boolean;
};

/** Une ligne telle qu'elle sort. Second verrou : l'état se relit ici, pas seulement dans le filtre. */
function servedItem({ state, depositSeal, depositKeyId, depositUnreadableAt, wrappedDek, ...common }: ReadRow, deposits: boolean): ServedItem | null {
  if (!readableStates(deposits).includes(state)) return null;
  if (state === 'COMMITTED') return { ...common, wrappedDek };
  const key = depositKeyId ? { depositSeal, depositKeyId, unreadable: Boolean(depositUnreadableAt) } : { wrappedDek };
  return { ...common, origin: 'deposit', ...key };
}

/** Un élément gardé, dans la forme de la liste ; `null` : absent, en cours, ou d'un état que ce client ne lit pas. */
export async function kernelItemServed(prisma: KernelPrisma, id: string, deposits: boolean) {
  const row = await prisma.kernelItem.findFirst({ where: { id, state: { in: readableStates(deposits) } }, select: KERNEL_ITEM_SELECT });
  return row && servedItem(row, deposits);
}

/**
 * Combien de lignes tiennent dans le budget, une au moins. Une ligne sans poids
 * date d'avant ce lot. Un média compte alors zéro, pour garder aux clients
 * livrés leurs pages d'avant ; dans KEPT, où aucune ne devrait exister, elle
 * compte au plafond.
 */
function rowsWithin(folder: KernelFolder, rows: ReadonlyArray<{ manifestBytes: number | null }>): number {
  const budget = pageBudget(folder);
  const unweighed = isKernelKeptFolder(folder) ? KERNEL_LIMITS.maxSealedManifestBytes : 0;
  const totals = rows.reduce<number[]>((sums, row) => [...sums, (sums.at(-1) ?? 0) + (row.manifestBytes ?? unweighed)], []);
  return Math.max(1, totals.filter((total) => total <= budget).length);
}

export async function kernelItemPage(
  prisma: KernelPrisma,
  scope: { vaultId: string; epoch: number; category: KernelFolder },
  { cursor, limit, deposits }: { readonly cursor: string | null; readonly limit: number; readonly deposits: boolean },
) {
  const weighed = await prisma.kernelItem.findMany({
    where: { ...scope, state: { in: readableStates(deposits) }, ...(cursor ? { id: { lt: cursor } } : {}) },
    orderBy: { id: 'desc' },
    take: limit + 1,
    select: { id: true, manifestBytes: true },
  });
  const page = weighed.slice(0, limit);
  const ids = page.slice(0, rowsWithin(scope.category, page)).map(({ id }) => id);
  if (ids.length === 0) return { items: [], hasMore: false, nextCursor: null };
  const rows = await prisma.kernelItem.findMany({ where: { id: { in: ids }, vaultId: scope.vaultId }, orderBy: { id: 'desc' }, select: KERNEL_ITEM_SELECT });
  const items = rows.map((row) => servedItem(row, deposits)).filter((item) => item !== null);
  const hasMore = weighed.length > ids.length;
  // Le curseur suit la dernière ligne PESÉE : supprimée entre les deux lectures, elle n'en cache aucune autre.
  return { items, hasMore, nextCursor: hasMore ? ids[ids.length - 1]! : null };
}
