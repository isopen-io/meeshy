/**
 * Ce qu'un coffre porte de ses dépôts (#25158) : la paire de chaque dossier, le
 * réglage, et la ligne d'un ajout avec code quand elle rencontre un dépôt.
 *
 * Le code gagne toujours sur le dépôt, jamais l'inverse. Un `_id` ne porte
 * qu'UNE clé d'élément, pour toujours : remplacer, c'est une ligne neuve.
 */
import { ObjectId } from 'mongodb';
import type { KernelDepositGrant, KernelDepositPair, KernelDepositSettingReply, KernelDepositStatus } from '@meeshy/shared/types/kernel-deposit';
import { KERNEL_FOLDERS, KERNEL_KEPT_FOLDER, KERNEL_LIMITS, isKernelFolder, type KernelFolder } from '@meeshy/shared/types/kernel-kept';
import type { KernelCategoryKey, KernelItem, KernelVault, Prisma } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { KernelServiceError, kernelRetryLater } from './kernel-errors';
import { kernelPartKeys } from './kernel-erase';
import { isClientItemId, isSealedKey, partsMatchCipherSize, sealedManifestBytes } from './kernel-kept-store';
import { kernelSizeBucket, sessionQuota } from './kernel-quota';
import { admitItem, awaitingHash, isAbandonedWait, isAwaitingRoom, requireRoom, withdrawItem } from './kernel-room';
import { settledWrite, unset, type KernelPrisma } from './kernel-writes';

const logger = enhancedLogger.child({ module: 'KernelDeposit' });

/** L'interrupteur ferme la création de dépôts, jamais leur lecture. Lu à chaque appel. */
export const kernelDepositsEnabled = (): boolean => process.env.KERNEL_DEPOSIT_ENABLED === 'true';

export type VaultEpoch = { readonly vaultId: string; readonly epoch: number };
export type RemoveFiles = (keys: readonly string[]) => Promise<void>;

/** Un dépôt que personne n'a encore converti, en cours ou gardé. */
export const UNCONVERTED = { NOT: unset('depositKeyId') } as const;
/** Ce que la prochaine ouverture verra : ni converti, ni marqué illisible. */
export const UNSEEN = { ...UNCONVERTED, AND: [unset('depositUnreadableAt')] };

// ── La paire d'un dossier ────────────────────────────────────────────────────

/** LA ligne de clé d'un dossier : exactement une, ou le dossier n'a pas de dépôt. */
function authoritativeKey(keys: readonly KernelCategoryKey[], { vaultId, epoch }: VaultEpoch, folder: KernelFolder): KernelCategoryKey | null {
  const rows = keys.filter((key) => key.category === folder && key.epoch === epoch);
  if (rows.length > 1) logger.error('Kernel folder has several key rows, no deposit there', undefined, { vaultId, folder, epoch });
  return rows.length === 1 ? rows[0]! : null;
}

export async function depositKeyRow(prisma: KernelPrisma, vault: VaultEpoch, folder: KernelFolder): Promise<KernelCategoryKey | null> {
  const place = { vaultId: vault.vaultId, category: folder, epoch: vault.epoch };
  return authoritativeKey(await prisma.kernelCategoryKey.findMany({ where: place, take: 2 }), vault, folder);
}

export function depositPairOf(key: KernelCategoryKey | null): KernelDepositPair | null {
  if (!key?.depositKeyId || !key.depositPublicKey || !key.depositSealedPrivateKey) return null;
  return { folder: key.category as KernelFolder, keyId: key.depositKeyId, publicKey: key.depositPublicKey, sealedPrivateKey: key.depositSealedPrivateKey };
}

const depositPairs = (keys: readonly KernelCategoryKey[], vault: VaultEpoch) => KERNEL_FOLDERS.flatMap((folder) => {
  const key = authoritativeKey(keys, vault, folder);
  const pair = depositPairOf(key);
  return pair ? [{ pair, ownCode: key!.mode === 'OWN_CODE' }] : [];
});

// ── Le réglage, le statut, le grant ──────────────────────────────────────────

export const depositSetting = (vault: KernelVault): KernelDepositSettingReply => ({
  requiresCode: Boolean(vault.depositRequiresCodeAt),
  settingSeal: vault.depositSettingSeal ?? null,
  settingVersion: vault.depositSettingVersion ?? 0,
});

export async function depositStatus(prisma: KernelPrisma, vault: KernelVault, keys: readonly KernelCategoryKey[], available: boolean): Promise<KernelDepositStatus> {
  const scope = { vaultId: vault.id, epoch: vault.epoch };
  const { requiresCode, settingVersion } = depositSetting(vault);
  return {
    available,
    requiresCode,
    settingVersion,
    unconverted: await prisma.kernelItem.count({ where: { ...scope, state: 'DEPOSITED', ...UNSEEN } }),
    folders: depositPairs(keys, scope).map(({ pair: { folder, keyId } }) => ({ folder, keyId })),
  };
}

/** La paire d'un dossier à code propre ne sort qu'à l'ouverture de CE dossier, comme sa clé. */
export function depositGrant(vault: KernelVault, keys: readonly KernelCategoryKey[], target: 'VAULT' | KernelFolder): KernelDepositGrant {
  const scope = { vaultId: vault.id, epoch: vault.epoch };
  return {
    ...scope,
    ...depositSetting(vault),
    keys: depositPairs(keys, scope)
      .filter(({ pair, ownCode }) => (target === 'VAULT' ? !ownCode : pair.folder === target))
      .map(({ pair }) => pair),
  };
}

// ── Les lignes ───────────────────────────────────────────────────────────────

export const isPendingDeposit = (item: Pick<KernelItem, 'state' | 'depositKeyId'>): boolean => item.state === 'PENDING' && Boolean(item.depositKeyId);

export const kernelStorageKey = (vaultId: string, itemId: string): string => `kernel/${vaultId}/${itemId}`;

type NewItem = Omit<Prisma.KernelItemUncheckedCreateInput, 'id' | 'storageKey' | 'state'> & { readonly vaultId: string };

/**
 * Crée une ligne avec son `_id` tiré d'avance et son `storageKey`, en UNE
 * écriture ; elle attend sa place, `admitItem` la lui donne. `replacing` : le
 * dépôt en cours qu'elle remplace, tel qu'il a été LU, supprimé dans la même
 * transaction ; ses parts partent ensuite. `null` : une autre requête est passée
 * avant, il faut relire. `sameLease` : seulement si son jeton n'a pas été
 * renouvelé depuis.
 */
export async function placeItem(
  prisma: KernelPrisma,
  item: NewItem,
  { replacing, removeFiles }: { readonly replacing: { readonly item: KernelItem; readonly sameLease?: boolean } | null; readonly removeFiles: RemoveFiles },
): Promise<KernelItem | null> {
  const id = new ObjectId().toHexString();
  const data = { ...item, id, storageKey: kernelStorageKey(item.vaultId, id), state: 'PENDING', depositTokenHash: awaitingHash(item.depositTokenHash ?? id) };
  try {
    if (!replacing) return await prisma.kernelItem.create({ data });
    const { item: old, sameLease } = replacing;
    const replaced = await settledWrite(prisma, async (tx) => {
      const gone = await tx.kernelItem.deleteMany({
        where: { id: old.id, vaultId: old.vaultId, state: 'PENDING', depositSeal: old.depositSeal, ...(sameLease ? { depositTokenHash: old.depositTokenHash, depositExpiresAt: old.depositExpiresAt } : {}) },
      });
      if (gone.count === 1) await tx.kernelItem.create({ data });
      return gone;
    });
    if (replaced !== 1) return null;
    await removeFiles(kernelPartKeys(old));
    return await prisma.kernelItem.findFirst({ where: { id } });
  } catch (error) {
    const winner = await prisma.kernelItem.findFirst({ where: { vaultId: item.vaultId, clientItemId: item.clientItemId } });
    if (winner && winner.id !== replacing?.item.id) return null;
    throw error;
  }
}

/** Une décision prise sur une ligne lue se reprend quand la ligne a changé ; elle ne se reprend pas sans fin. */
export async function untilSettled<T>(decide: () => Promise<T | null>, tries = 5): Promise<T> {
  const answer = await decide();
  if (answer !== null) return answer;
  if (tries <= 1) throw kernelRetryLater();
  return untilSettled(decide, tries - 1);
}

// ── L'ajout avec code ────────────────────────────────────────────────────────

const refuse = (reason: string): never => { throw new KernelServiceError('INVALID_INPUT', { reason }); };

export type SessionItemInput = { readonly clientItemId: string; readonly category: string; readonly encryptedManifest: string; readonly wrappedDek: string; readonly cipherSize: number; readonly partCount: number };

/** 512 parts de 8 Mio chiffrés. */
const KERNEL_MAX_PARTS = KERNEL_LIMITS.maxPlainSize / KERNEL_LIMITS.plainPartBytes;

export function readSessionItem(input: SessionItemInput) {
  const { category, clientItemId, encryptedManifest, wrappedDek, cipherSize, partCount } = input;
  if (!isKernelFolder(category)) return refuse('category');
  if (!isClientItemId(clientItemId)) return refuse('clientItemId');
  if (!isSealedKey(wrappedDek)) return refuse('wrappedDek');
  if (!Number.isInteger(partCount) || partCount < 1 || partCount > KERNEL_MAX_PARTS) return refuse('partCount');
  if (!partsMatchCipherSize(partCount, cipherSize)) return refuse('cipherSize');
  const manifestBytes = sealedManifestBytes(encryptedManifest);
  if (manifestBytes === null) return refuse('manifest');
  return { category, clientItemId, encryptedManifest, manifestBytes, wrappedDek, cipherSize: kernelSizeBucket(cipherSize), partCount };
}

/**
 * L'ajout avec code : crée, reprend, ou remplace un dépôt en cours. Un élément
 * déjà déposé se rend tel quel : il est gardé, il n'y a rien à envoyer.
 */
export function createSessionItem(prisma: KernelPrisma, vault: VaultEpoch, input: ReturnType<typeof readSessionItem>, removeFiles: RemoveFiles): Promise<KernelItem> {
  const { vaultId, epoch } = vault;
  const rooms = async () => {
    const open = await prisma.kernelVault.findFirst({ where: { id: vaultId, state: 'ACTIVE', epoch }, select: { id: true } });
    if (!open) throw new KernelServiceError('VAULT_DESTROYED');
    return [sessionQuota(vault)];
  };
  const withdraw = (item: KernelItem) => withdrawItem(prisma, item, removeFiles);
  const admit = (item: KernelItem) => admitItem(prisma, item, { tokenHash: null, rooms, withdraw: () => withdraw(item) });
  return untilSettled(async () => {
    const existing = await prisma.kernelItem.findFirst({ where: { vaultId, clientItemId: input.clientItemId } });
    // La réponse livre la clé de l'élément : elle ne sort que par le dossier où il est rangé.
    if (existing && existing.category !== input.category) return refuse('clientItemId');
    if (existing && !isPendingDeposit(existing)) {
      if (isAbandonedWait(existing)) return withdraw(existing).then(() => null);
      if (isAwaitingRoom(existing)) return admit(existing);
      if (existing.storageKey) return existing;
      return prisma.kernelItem.update({ where: { id: existing.id }, data: { storageKey: kernelStorageKey(vaultId, existing.id) } });
    }
    await requireRoom(prisma, [sessionQuota(vault)], input.cipherSize, existing?.id);
    const item = await placeItem(prisma, { ...input, vaultId, epoch }, { replacing: existing && { item: existing }, removeFiles });
    return item && admit(item);
  });
}

/** Valide un ajout avec code, et lui seul : une ligne née d'un dépôt n'a pas de clé à lire ici. */
export async function commitSessionItem(prisma: KernelPrisma, item: KernelItem, now: Date, partsPresent: (item: KernelItem) => Promise<boolean>): Promise<KernelItem> {
  if (item.state === 'COMMITTED') return item;
  if (item.state !== 'PENDING' || item.depositKeyId || !isSealedKey(item.wrappedDek)) return refuse('deposit');
  if (!(await partsPresent(item))) return refuse('missing-parts');
  await settledWrite(prisma, (tx) => tx.kernelItem.updateMany({
    where: { id: item.id, vaultId: item.vaultId, epoch: item.epoch, state: 'PENDING', wrappedDek: item.wrappedDek, AND: [unset('depositKeyId')] },
    data: { state: 'COMMITTED', committedAt: now, depositTokenHash: null },
  }));
  const kept = await prisma.kernelItem.findFirst({ where: { id: item.id, vaultId: item.vaultId } });
  if (!kept) return refuse('not-found');
  if (kept.state !== 'COMMITTED') throw kernelRetryLater();
  return kept;
}

/** Un dossier `KEPT` sans clé de l'époque ne reçoit rien. */
export async function requireFolderReady(prisma: KernelPrisma, vault: VaultEpoch, folder: KernelFolder): Promise<void> {
  if (folder !== KERNEL_KEPT_FOLDER) return;
  const key = await prisma.kernelCategoryKey.findFirst({ where: { vaultId: vault.vaultId, category: folder, epoch: vault.epoch } });
  if (!key) refuse('folder-not-ready');
}
