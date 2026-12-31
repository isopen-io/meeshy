/**
 * Le code d'un dossier oublié se remplace avec celui du Kernel (#26902, décision du porteur).
 *
 * La clé d'un dossier à code propre est enveloppée sous HKDF(MK ‖ export_key du dossier) : sans le code du dossier,
 * personne ne la rouvre. L'appareil en dépose donc une COPIE, scellée sous une clé dérivée de MK seule et liée au dossier
 * et à l'époque (`KernelCrypto.sealRecoveryKey`). La passerelle ne voit ni MK, ni la clé, ni la copie ouverte.
 *
 * - La copie ne sort que d'une ouverture du Kernel qui la DEMANDE : la même requête vient de prouver le code du Kernel,
 *   et un code faux y compte comme tout autre. Ni l'état, ni une session ouverte depuis un moment ne la donnent.
 * - Elle ne survit jamais à un changement de code qui ne la redonne pas : un client d'avant ce lot l'efface sans le
 *   savoir, et la prochaine ouverture du dossier par un client à jour la repose.
 */
import { isKernelFolder, type KernelFolder } from '@meeshy/shared/types/kernel-kept';
import type { KernelCategoryKey } from '@meeshy/shared/prisma/client';
import type { KernelDepositGrant } from '@meeshy/shared/types/kernel-deposit';
import { depositGrant } from './kernel-deposit-store';
import { openFolderHere } from './kernel-erase';
import { KernelServiceError } from './kernel-errors';
import { openedFolderKey } from './kernel-folder-access';
import { isSealedKey } from './kernel-kept-store';
import { settledWrite, unset, type KernelPrisma, type KernelTx } from './kernel-writes';

/** La copie d'un dossier, remise à l'appareil qui vient de prouver le code du Kernel. */
export type KernelFolderRecovery = { readonly folder: KernelFolder; readonly recoveryKey: string };

/** Ce que l'état dit d'un dossier à code propre : son code se remplace-t-il avec celui du Kernel ? Muet sur un dossier hérité. */
export const recoverableState = (key: { readonly mode?: string; readonly recoveryKey?: string | null } | undefined): { readonly recoverable?: boolean } =>
  key?.mode === 'OWN_CODE' ? { recoverable: Boolean(key.recoveryKey) } : {};

/** Le dossier qu'une ouverture du Kernel demande à rendre ; absent chez un client qui ouvre seulement. */
export function readRecovering(value: unknown): KernelFolder | null {
  if (value === undefined || value === null) return null;
  if (!isKernelFolder(value)) throw new KernelServiceError('INVALID_INPUT', { reason: 'recover' });
  return value;
}

/** La copie jointe à un nouveau code ; absente chez un client d'avant ce lot. */
export function readRecoveryKey(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (!isSealedKey(value)) throw new KernelServiceError('INVALID_INPUT', { reason: 'recoveryKey' });
  return value;
}

/**
 * Dans la transaction qui vient d'accepter le code du Kernel : la copie telle qu'elle est ICI, et le dossier ouvert dans
 * cette session, pour que son code se change ensuite par le chemin de toujours. La ligne s'écrit d'une valeur neuve, sinon
 * un changement de code au même instant n'entrerait pas en conflit. `null` : aucune copie, rien ne s'ouvre.
 */
export async function recoverFolderHere(tx: KernelTx, session: { readonly id: string; readonly vaultId: string; readonly epoch: number }, folder: KernelFolder, now: Date): Promise<KernelFolderRecovery | null> {
  const key = await tx.kernelCategoryKey.findFirst({ where: { vaultId: session.vaultId, category: folder } });
  if (!key || key.mode !== 'OWN_CODE' || key.epoch !== session.epoch || !key.recoveryKey) return null;
  await tx.kernelCategoryKey.updateMany({ where: { id: key.id }, data: { updatedAt: new Date(Math.max(now.getTime(), key.updatedAt.getTime() + 1)) } });
  if (!(await openFolderHere(tx, session.id, folder))) throw new KernelServiceError('SESSION_REQUIRED');
  return { folder, recoveryKey: key.recoveryKey };
}

/** Un dossier rendu donne aussi sa paire de dépôt, comme à son ouverture par son code. */
export function withRecoveredDeposits(deposit: KernelDepositGrant, vault: Parameters<typeof depositGrant>[0], keys: readonly KernelCategoryKey[], recovery: KernelFolderRecovery): KernelDepositGrant {
  return { ...deposit, keys: [...deposit.keys, ...depositGrant(vault, keys, recovery.folder).keys] };
}

type Opened = { readonly vaultId: string; readonly epoch: number; readonly openedCategories: readonly string[] };

/**
 * La copie d'un dossier posée APRÈS son code : celui d'avant ce lot, ou qu'un client d'avant vient de changer. L'appareil
 * vient d'ouvrir le dossier ; `wrappedKey` nomme la clé qu'il a ouverte, et un code changé entre-temps fait échouer
 * l'écriture. Une copie en place ne se remplace pas. Rend ce qui est vrai après coup.
 */
export async function keepRecoveryKey(prisma: KernelPrisma, session: Opened, input: { readonly folder: unknown; readonly wrappedKey: unknown; readonly recoveryKey: unknown }): Promise<{ readonly folder: KernelFolder; readonly recoverable: boolean }> {
  const { folder, wrappedKey } = input;
  if (!isKernelFolder(folder)) throw new KernelServiceError('INVALID_INPUT', { reason: 'folder' });
  const recoveryKey = readRecoveryKey(input.recoveryKey);
  if (!recoveryKey || !isSealedKey(wrappedKey)) throw new KernelServiceError('INVALID_INPUT', { reason: recoveryKey ? 'wrappedKey' : 'recoveryKey' });
  const key = await openedFolderKey(prisma, session, folder);
  if (key?.mode !== 'OWN_CODE' || key.epoch !== session.epoch) throw new KernelServiceError('CATEGORY_NOT_OWN_CODE');
  const written = await settledWrite(prisma, (tx) => tx.kernelCategoryKey.updateMany({
    where: { id: key.id, mode: 'OWN_CODE', wrappedKey, AND: [unset('recoveryKey')] },
    data: { recoveryKey },
  }));
  return { folder, recoverable: written === 1 || Boolean(key.recoveryKey) };
}
