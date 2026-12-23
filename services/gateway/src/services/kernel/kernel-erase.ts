/**
 * Effacer UNE époque d'un coffre (#26091, audit R1).
 *
 * Un coffre détruit se recrée sur la même ligne, à l'époque suivante. Deux
 * effacements peuvent se croiser (double appui, app et courriel, reprise après
 * un redémarrage) et le second finir après une recréation : tout ce qui
 * s'efface ici se borne donc à l'époque lue au départ, jamais au seul coffre.
 *
 * Éléments, clés et sessions portent leur époque. Le compteur d'essais n'en a
 * pas : il se borne à l'instant de l'effacement, avant lequel rien du coffre
 * suivant n'existe. Un lien de courriel porte la sienne DANS le jeton.
 */
import { randomBytes } from 'node:crypto';
import type { KernelAttemptContext, KernelNotices } from './KernelVaultService';
import { settledWrite, unset, type KernelPrisma } from './kernel-writes';

export type KernelErasure = { readonly vaultId: string; readonly userId: string; readonly epoch: number; readonly erasedAt: Date; readonly reason: string };

type RemoveFiles = (keys: readonly string[]) => Promise<void>;

/** Durée de vie d'un essai OPAQUE en cours : passé ce délai, c'est une ouverture interrompue (#26124). */
export const KERNEL_PENDING_ATTEMPT_MS = 2 * 60 * 1000;
/** Aucun essai en cours. */
export const NO_PENDING_ATTEMPT = { pendingLoginId: null, pendingExpiresAt: null, pendingServerState: null, pendingTarget: null } as const;
/** Le lien « Tout supprimer maintenant » vit 7 jours. */
export const KERNEL_DESTROY_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** `époque.aléa` : couverte par l'empreinte stockée, l'époque ne se falsifie pas. */
export function newDestroyToken(epoch: number): string {
  return `${epoch}.${randomBytes(32).toString('base64url')}`;
}

/** Un jeton émis avant ce format ne dit pas son époque : `null`, il reste accepté jusqu'à son expiration. */
export function destroyTokenEpoch(token: string): number | null {
  const [, epoch] = /^(\d{1,9})\./.exec(token) ?? [];
  return epoch === undefined ? null : Number(epoch);
}

/** Les clés de stockage des parts d'un élément : `kernel/<coffre>/<élément>/<n>`. */
export function kernelPartKeys(item: { storageKey: string; partCount: number }): string[] {
  if (!item.storageKey) return [];
  return Array.from({ length: Math.max(0, item.partCount) }, (_, n) => `${item.storageKey}/${n}`);
}

/** Les clés, les sessions et les liens de l'époque effacée. */
async function eraseKernelAccess(prisma: KernelPrisma, { vaultId, epoch, erasedAt }: KernelErasure): Promise<void> {
  const upToEpoch = { vaultId, epoch: { lte: epoch } };
  await prisma.kernelCategoryKey.deleteMany({ where: upToEpoch });
  await prisma.kernelSession.deleteMany({ where: upToEpoch });
  await prisma.kernelDestroyToken.deleteMany({ where: { vaultId, expiresAt: { lte: new Date(erasedAt.getTime() + KERNEL_DESTROY_TOKEN_TTL_MS) } } });
}

/** Les éléments de l'époque effacée, fichiers d'abord. */
async function eraseKernelItems(
  prisma: KernelPrisma,
  { vaultId, epoch }: KernelErasure,
  removeFiles: RemoveFiles
): Promise<void> {
  for (;;) {
    const batch = await prisma.kernelItem.findMany({ where: { vaultId, epoch: { lte: epoch } }, take: 200, select: { id: true, storageKey: true, partCount: true } });
    if (batch.length === 0) return;
    for (const item of batch) await removeFiles(kernelPartKeys(item));
    await prisma.kernelItem.deleteMany({ where: { id: { in: batch.map(({ id }) => id) } } });
  }
}

/**
 * Remet le compteur à zéro, borné à ce qui existait à `asOf` : un effacement
 * en retard ne rend pas ses essais à qui devine le code du coffre suivant.
 */
export async function resetKernelLedger(prisma: KernelPrisma, vaultId: string, asOf: Date): Promise<void> {
  await prisma.kernelAttemptLedger.updateMany({
    where: {
      vaultId,
      AND: [
        { OR: [...unset('lastFailureAt').OR, { lastFailureAt: { lte: asOf } }] },
        { OR: [...unset('interruptedAt').OR, { interruptedAt: { lte: asOf } }] },
        { OR: [...unset('pendingExpiresAt').OR, { pendingExpiresAt: { lte: new Date(asOf.getTime() + KERNEL_PENDING_ATTEMPT_MS) } }] },
      ],
    },
    data: {
      consecutiveFailures: 0, lockedUntil: null, ...NO_PENDING_ATTEMPT,
      interruptedOpenings: 0, interruptedAt: null, interruptedWindowAt: null, interruptedInWindow: 0,
    },
  });
}

/**
 * Tout ce qui reste d'une époque en DESTROYING, puis DESTROYED. Rejouable : c'est aussi la reprise d'un effacement
 * interrompu. Rend vrai à celui qui l'a CLOS, et à lui seul : c'est lui qui prévient le propriétaire.
 */
export async function eraseKernelEpoch(prisma: KernelPrisma, erasure: KernelErasure, removeFiles: RemoveFiles): Promise<boolean> {
  await eraseKernelAccess(prisma, erasure);
  await resetKernelLedger(prisma, erasure.vaultId, erasure.erasedAt);
  await eraseKernelItems(prisma, erasure, removeFiles);
  const closed = await settledWrite(prisma, (tx) => tx.kernelVault.updateMany({
    where: { id: erasure.vaultId, epoch: erasure.epoch, state: 'DESTROYING' },
    data: { state: 'DESTROYED' },
  }));
  return closed === 1;
}

/** Le journal de sécurité et le courriel « ton Kernel est effacé ». */
export async function announceErased(
  notices: KernelNotices,
  { userId, vaultId, reason, erasedAt }: KernelErasure,
  { context, consecutiveFailures, destroyAt }: { readonly context: KernelAttemptContext | null; readonly consecutiveFailures: number; readonly destroyAt: number }
): Promise<void> {
  await notices.recordSecurityEvent({
    userId, eventType: 'KERNEL_DESTROYED', severity: 'CRITICAL', status: 'SUCCESS',
    description: `My Kernel destroyed (${reason})`, metadata: { reason, consecutiveFailures }, context,
  });
  await notices.sendAlert({ userId, vaultId, email: 'destroyed', consecutiveFailures, lockedUntil: null, destroyAt, context, destroyToken: null, at: erasedAt });
}

/** Les effacements commencés avant `before` et jamais finis, les plus anciens d'abord. */
export async function interruptedErasures(prisma: KernelPrisma, before: Date): Promise<readonly KernelErasure[]> {
  const vaults = await prisma.kernelVault.findMany({
    where: { state: 'DESTROYING', OR: [...unset('destroyedAt').OR, { destroyedAt: { lte: before } }] },
    orderBy: { destroyedAt: 'asc' },
    take: 50,
  });
  return vaults.map(({ id, userId, epoch, destroyedAt, destroyedReason }) => ({
    vaultId: id, userId, epoch, erasedAt: destroyedAt ?? before, reason: destroyedReason ?? 'UNKNOWN',
  }));
}
