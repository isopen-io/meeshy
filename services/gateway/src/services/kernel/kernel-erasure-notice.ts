/**
 * « Ton Kernel est effacé », dit une fois et toujours (#26096).
 *
 * L'annonce naît dans la transaction qui clôt l'effacement : une passerelle qui
 * s'arrête juste après laisse une annonce due, que la reprise envoie. QUICONQUE
 * l'envoie la réserve d'abord (`dueAt` repoussé) : deux n'écrivent pas ensemble.
 * Reste l'arrêt entre le départ du courriel et sa marque, qu'aucune base ne
 * ferme : on préfère alors un second courriel à un silence.
 */
import { KERNEL_DESTROY_AT } from '@meeshy/shared/utils/kernel-attempt-policy';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { KernelAttemptContext, KernelNotices } from './KernelVaultService';
import { settledWrite, type KernelPrisma } from './kernel-writes';

const logger = enhancedLogger.child({ module: 'KernelErasureNotice' });

const MINUTE_MS = 60 * 1000;
/** Le temps laissé à la requête qui a clos l'effacement pour prévenir elle-même. */
export const KERNEL_NOTICE_LEASE_MS = 10 * MINUTE_MS;
/** L'attente après un envoi manqué, quintuplée à chaque fois : 1 h, 6 h, 31 h puis 156 h, une panne de six jours se rattrape. */
export const KERNEL_NOTICE_RETRY_MS = 60 * MINUTE_MS;
const RETRY_GROWTH = 5;
/** Un fournisseur peut livrer sans le confirmer : le propriétaire ne reçoit jamais plus de courriels que cela. */
export const KERNEL_NOTICE_TRIES = 5;
/** Au-delà, et après un envoi réellement tenté, l'adresse ne répondra plus : l'annonce s'arrête, le journal de sécurité garde l'effacement. */
export const KERNEL_NOTICE_GIVE_UP_MS = 7 * 24 * 60 * MINUTE_MS;

export type KernelErasureNotice = {
  readonly id: string;
  readonly vaultId: string;
  readonly userId: string;
  readonly epoch: number;
  readonly reason: string;
  readonly erasedAt: Date;
  readonly dueAt: Date;
  readonly tries: number;
  readonly journaledAt?: Date | null;
  readonly mailedAt?: Date | null;
};

type Announcement = { readonly context: KernelAttemptContext | null; readonly destroyAt: number; readonly now: Date };

/** Réserve cet envoi : `false`, un autre l'a pris. */
async function reserve(prisma: KernelPrisma, { id, dueAt, tries, erasedAt }: KernelErasureNotice, now: Date): Promise<boolean> {
  // Jamais au-delà de l'abandon : la ligne ne dort pas un mois après le dernier envoi.
  const wait = now.getTime() + KERNEL_NOTICE_RETRY_MS * RETRY_GROWTH ** tries;
  const next = new Date(Math.max(now.getTime() + MINUTE_MS, Math.min(wait, erasedAt.getTime() + KERNEL_NOTICE_GIVE_UP_MS + MINUTE_MS)));
  return (await settledWrite(prisma, (tx) => tx.kernelErasureNotice.updateMany({ where: { id, dueAt }, data: { dueAt: next, tries: tries + 1 } }))) === 1;
}

/** Le journal de sécurité puis le courriel, chacun une fois ; l'annonce ne part qu'avec les deux. */
export async function announceErased(
  prisma: KernelPrisma,
  notices: KernelNotices,
  notice: KernelErasureNotice,
  { context, destroyAt, now }: Announcement
): Promise<void> {
  if (!(await reserve(prisma, notice, now))) return;
  const { id, userId, vaultId, reason, erasedAt, journaledAt, mailedAt } = notice;
  // « 0 échec » fait écrire « à ta demande » au courriel.
  const consecutiveFailures = reason === 'FAILURES' ? destroyAt : 0;
  // Deux acteurs, deux types (#21620) : la trace d'un effacement demandé est celle du propriétaire, l'autre celle de qui s'est trompé dix fois.
  // Une raison inconnue n'est jamais prêtée au propriétaire.
  const byOwner = reason === 'USER_REQUEST' || reason === 'EMAIL_LINK';
  const event = byOwner ? { eventType: 'KERNEL_DESTROYED_BY_OWNER' as const } : { eventType: 'KERNEL_DESTROYED' as const };
  const mark = (done: { journaledAt: Date } | { mailedAt: Date }) => prisma.kernelErasureNotice.updateMany({ where: { id }, data: done });
  const journaled = Boolean(journaledAt) || (await notices.recordSecurityEvent({
    userId, ...event, severity: 'CRITICAL', status: 'SUCCESS',
    description: `My Kernel destroyed (${reason})`, metadata: { reason, consecutiveFailures }, context,
  })) !== false;
  if (journaled && !journaledAt) await mark({ journaledAt: now });
  const mailed = Boolean(mailedAt) || (await notices.sendAlert({
    userId, vaultId, email: 'destroyed', consecutiveFailures, lockedUntil: null, destroyAt, context, destroyToken: null, at: erasedAt,
  })) !== false;
  if (mailed && !mailedAt) await mark({ mailedAt: now });
  // Trop vieille, elle s'arrête ici, l'envoi tenté : une réservation coupée par un arrêt du serveur n'a, elle, rien envoyé.
  const late = now.getTime() - erasedAt.getTime() > KERNEL_NOTICE_GIVE_UP_MS;
  if (late && !(journaled && mailed)) logger.error('Kernel erasure notice given up', undefined, { vaultId, epoch: notice.epoch });
  if (late || (journaled && mailed)) await prisma.kernelErasureNotice.deleteMany({ where: { id } });
}

/** Un échec est journalisé, et l'annonce reste due : la reprise l'enverra. */
export async function announceErasedOrLater(prisma: KernelPrisma, notices: KernelNotices, notice: KernelErasureNotice, announcement: Announcement): Promise<void> {
  try {
    await announceErased(prisma, notices, notice, announcement);
  } catch (error) {
    logger.error('Kernel erasure notice still due', error, { vaultId: notice.vaultId, epoch: notice.epoch });
  }
}

/** Reprend les annonces restées dues, une par une : celle qui échoue ne retient pas les autres. */
export async function resumeErasureNotices(prisma: KernelPrisma, notices: KernelNotices, clock: () => Date): Promise<void> {
  const now = clock();
  const due = await prisma.kernelErasureNotice.findMany({ where: { dueAt: { lte: now } }, orderBy: { dueAt: 'asc' }, take: 50 });
  for (const notice of due) {
    try {
      if (notice.tries >= KERNEL_NOTICE_TRIES) {
        logger.error('Kernel erasure notice given up', undefined, { vaultId: notice.vaultId, epoch: notice.epoch });
        await prisma.kernelErasureNotice.deleteMany({ where: { id: notice.id } });
        continue;
      }
      await announceErased(prisma, notices, notice, { context: null, destroyAt: KERNEL_DESTROY_AT, now: clock() });
    } catch (error) {
      logger.error('Kernel erasure notice still due', error, { vaultId: notice.vaultId, epoch: notice.epoch });
    }
  }
}
