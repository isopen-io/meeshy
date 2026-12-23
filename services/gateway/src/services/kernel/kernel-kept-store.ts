/**
 * My Kernel — ce que le dossier `KEPT` ajoute au coffre (#26055) : sa clé, et
 * une page d'éléments dont le POIDS est borné. Un message gardé porte tout son
 * corps dans son manifeste scellé (1,4 Mo au plus) : cent lignes lues d’un
 * coup en feraient 140.
 */
import {
  KERNEL_KEPT_FOLDER,
  KERNEL_LIMITS,
  type KernelFolder,
} from '@meeshy/shared/types/kernel-kept';
import type { KernelPrisma } from './KernelVaultService';

export type KernelKeptFolder = typeof KERNEL_KEPT_FOLDER;
export type KernelFolderKey = { readonly folder: KernelKeptFolder; readonly wrappedKey: string };

/** Une clé de 32 octets scellée (nonce 12 + tag 16), base64url sans bourrage. Une clé fausse ne se remplacerait plus : elle se refuse à l'entrée. */
const SEALED_KEY = /^[A-Za-z0-9_-]{80}$/;

/** La clé KEPT d'une requête. `null` : aucune ; `undefined` : mal formée. Un dossier que ce serveur ne connaît pas est ignoré, l'état dit lesquels sont prêts. */
export function readKeptFolderKey(folders: ReadonlyArray<{ folder: string; wrappedKey: string }>): KernelFolderKey | null | undefined {
  const kept = folders.find(({ folder }) => folder === KERNEL_KEPT_FOLDER);
  if (!kept) return null;
  return SEALED_KEY.test(kept.wrappedKey) ? { folder: KERNEL_KEPT_FOLDER, wrappedKey: kept.wrappedKey } : undefined;
}

type KeyRow = { readonly category: string; readonly wrappedKey: string; readonly epoch: number };

/** La clé KEPT de l'époque en cours : une clé d'un coffre détruit n'ouvre plus rien. */
export const keptFolderKeys = (keys: readonly KeyRow[], epoch: number): KernelFolderKey[] =>
  keys
    .filter((key) => key.category === KERNEL_KEPT_FOLDER && key.epoch === epoch)
    .map(({ wrappedKey }) => ({ folder: KERNEL_KEPT_FOLDER, wrappedKey }));

/**
 * Pose la clé KEPT si elle manque et rend TOUJOURS celle qui est en place :
 * l'écraser perdrait tout le dossier. L'unicité `[vaultId, category]` tranche
 * entre deux appareils ; le perdant relit la clé du gagnant.
 */
export async function ensureKeptFolderKey(prisma: KernelPrisma, vault: { vaultId: string; epoch: number }, key: KernelFolderKey): Promise<KernelFolderKey> {
  const place = { vaultId: vault.vaultId, category: key.folder };
  const current = async () => keptFolderKeys(await prisma.kernelCategoryKey.findMany({ where: place }), vault.epoch)[0];
  const existing = await current();
  if (existing) return existing;
  await prisma.kernelCategoryKey.deleteMany({ where: { ...place, epoch: { lt: vault.epoch } } });
  try {
    await prisma.kernelCategoryKey.create({ data: { ...place, mode: 'INHERITED', wrappedKey: key.wrappedKey, epoch: vault.epoch } });
    return key;
  } catch (error) {
    const winner = await current();
    if (winner) return winner;
    throw error;
  }
}

/** Le poids stocké d'un manifeste ; `null` s'il dépasse la borne. */
export function sealedManifestBytes(encryptedManifest: string): number | null {
  const bytes = Buffer.byteLength(encryptedManifest, 'utf8');
  return bytes <= KERNEL_LIMITS.maxSealedManifestBytes ? bytes : null;
}

const MIB = 1024 * 1024;
/**
 * Le poids des manifestes d'une page. Une page de médias ne l'atteint pas avec
 * les vignettes de 256 px des clients livrés : ils la reçoivent entière.
 */
const pageBudget = (folder: KernelFolder): number => (folder === KERNEL_KEPT_FOLDER ? 2 : 16) * MIB;

export const KERNEL_ITEM_SELECT = {
  id: true, clientItemId: true, category: true, cipherSize: true, partCount: true, encryptedManifest: true, wrappedDek: true, createdAt: true,
} as const;

/** Combien de lignes tiennent dans le budget, une au moins. Une ligne d'avant ce lot n'a pas de poids : elle compte zéro. */
function rowsWithin(budget: number, rows: ReadonlyArray<{ manifestBytes: number | null }>): number {
  const totals = rows.reduce<number[]>((sums, row) => [...sums, (sums.at(-1) ?? 0) + (row.manifestBytes ?? 0)], []);
  return Math.max(1, totals.filter((total) => total <= budget).length);
}

export async function kernelItemPage(
  prisma: KernelPrisma,
  scope: { vaultId: string; epoch: number; category: KernelFolder },
  cursor: string | null,
  limit: number,
) {
  const weighed = await prisma.kernelItem.findMany({
    where: { ...scope, state: 'COMMITTED', ...(cursor ? { id: { lt: cursor } } : {}) },
    orderBy: { id: 'desc' },
    take: limit + 1,
    select: { id: true, manifestBytes: true },
  });
  const page = weighed.slice(0, limit);
  const ids = page.slice(0, rowsWithin(pageBudget(scope.category), page)).map(({ id }) => id);
  if (ids.length === 0) return { items: [], hasMore: false, nextCursor: null };
  const items = await prisma.kernelItem.findMany({ where: { id: { in: ids }, vaultId: scope.vaultId }, orderBy: { id: 'desc' }, select: KERNEL_ITEM_SELECT });
  const hasMore = weighed.length > ids.length;
  // Le curseur suit la dernière ligne PESÉE : supprimée entre les deux lectures, elle n'en cache aucune autre.
  return { items, hasMore, nextCursor: hasMore ? ids[ids.length - 1]! : null };
}
