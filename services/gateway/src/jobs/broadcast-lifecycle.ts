import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { unsetOrNull } from '../utils/prisma-unset';

type BroadcastDb = Pick<PrismaClient, 'adminBroadcast'>;
type Claim = { readonly broadcastId: string; readonly adminId: string; readonly now?: Date };

/**
 * Un envoi vivant écrit sa progression après chaque e-mail et chaque page de
 * notifications. Dix minutes sans une écriture : le processus qui l'envoyait
 * s'est arrêté (un e-mail attend au pire trente secondes ses fournisseurs).
 */
export const BROADCAST_SILENCE_MS = 10 * 60_000;
export const BROADCAST_SWEEP_EVERY_MS = 5 * 60_000;
const SWEEP_LIMIT = 100;

const silentSince = (now: Date): Date => new Date(now.getTime() - BROADCAST_SILENCE_MS);

const PREPARABLE_STATUSES = ['DRAFT', 'READY'];
export const isPreparable = (status: string): boolean => PREPARABLE_STATUSES.includes(status);

/** Enregistre une préparation et passe à `READY` ; `null` si l'envoi est parti entre-temps, sans rien écrire. */
export async function markReadyUnlessStarted(prisma: BroadcastDb, broadcastId: string, prepared: Prisma.AdminBroadcastUpdateInput) {
  try {
    return await prisma.adminBroadcast.update({
      where: { id: broadcastId, status: { in: PREPARABLE_STATUSES } },
      data: { ...prepared, status: 'READY' },
    });
  } catch (error) {
    if ((error as { readonly code?: unknown } | null)?.code === 'P2025') return null;
    throw error;
  }
}

/** Réserve l'envoi par e-mail. La base désigne un seul gagnant, même entre deux passerelles. */
export async function claimEmailSend(prisma: BroadcastDb, { broadcastId, adminId, now = new Date() }: Claim): Promise<boolean> {
  const { count } = await prisma.adminBroadcast.updateMany({
    where: { id: broadcastId, status: 'READY' },
    data: { status: 'SENDING', sentById: adminId, sentAt: now },
  });
  return count === 1;
}

/** Réserve la publication dans l'application : jamais lancée, terminée, ou sans signe de vie. */
export async function claimInAppSend(prisma: BroadcastDb, { broadcastId, adminId, now = new Date() }: Claim): Promise<boolean> {
  const { count } = await prisma.adminBroadcast.updateMany({
    where: {
      id: broadcastId,
      status: { in: ['READY', 'SENT'] },
      OR: [unsetOrNull('inAppSentAt'), { inAppCompletedAt: { not: null } }, { updatedAt: { lt: silentSince(now) } }],
    },
    data: { inAppSentById: adminId, inAppSentAt: now, inAppCompletedAt: null, inAppSentCount: 0, inAppFailedCount: 0 },
  });
  return count === 1;
}

/** Ce que l'administrateur doit savoir d'un envoi arrêté en route : combien sont partis, et qu'il ne reprendra pas. */
export const stoppedEmailMessage = (p: { readonly sent: number; readonly failed: number; readonly total: number; readonly cause: string }): string =>
  `Sending stopped (${p.cause}): at least ${p.sent} of ${p.total} emails left, ${p.failed} failed. ` +
  'Some recipients got it, others did not. It is not resumed, so that nobody receives it twice.';

export const stoppedInAppMessage = (p: { readonly sent: number; readonly cause: string }): string =>
  `In-app publication stopped (${p.cause}): at least ${p.sent} notifications left, others did not.`;

/**
 * Clôt les diffusions dont l'envoi s'est arrêté avec le processus qui le
 * portait. Elles ne reprennent pas : personne ne sait qui a déjà reçu le
 * message, et une diffusion n'écrit jamais deux fois à la même personne.
 */
export async function closeInterruptedBroadcasts(prisma: BroadcastDb, now: Date = new Date()): Promise<number> {
  const inAppRunning: Prisma.AdminBroadcastWhereInput = { inAppSentAt: { not: null }, AND: [unsetOrNull('inAppCompletedAt')] };
  const silent = await prisma.adminBroadcast.findMany({
    where: { updatedAt: { lt: silentSince(now) }, OR: [{ status: 'SENDING' }, inAppRunning] },
    select: { id: true, status: true, updatedAt: true, sentCount: true, failedCount: true, totalRecipients: true, inAppSentAt: true, inAppCompletedAt: true, inAppSentCount: true, inAppFailedCount: true },
    take: SWEEP_LIMIT,
  });
  let closed = 0;
  for (const row of silent) {
    const cause = 'the server restarted';
    const email = row.status === 'SENDING';
    const inApp = row.inAppSentAt != null && row.inAppCompletedAt == null;
    const messages = [
      ...(email ? [stoppedEmailMessage({ sent: row.sentCount, failed: row.failedCount, total: row.totalRecipients, cause })] : []),
      ...(inApp ? [stoppedInAppMessage({ sent: row.inAppSentCount, cause })] : []),
    ];
    const { count } = await prisma.adminBroadcast.updateMany({
      where: { id: row.id, updatedAt: row.updatedAt },
      data: {
        ...(email ? { status: 'FAILED', completedAt: now } : {}),
        ...(inApp ? { inAppCompletedAt: now, inAppFailedCount: Math.max(1, row.inAppFailedCount) } : {}),
        errorMessage: messages.join(' '),
      },
    });
    closed += count;
  }
  return closed;
}
