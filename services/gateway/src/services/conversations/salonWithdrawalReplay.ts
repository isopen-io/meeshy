import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { invalidateParticipantLookup } from '../../utils/participant-lookup-cache';
import { closeSalonEntry } from './salonEntryConfirmation';
import { salonWithdrawalBacklog, type MissedSalonWithdrawal, type SalonWithdrawalBacklog } from './salonWithdrawalBacklog';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'SalonWithdrawalReplay' });

/** Les fermetures manquées rejouées par passe du balayage horaire. */
export const SALON_WITHDRAWAL_REPLAY_BATCH = 200;

export type SalonWithdrawalReplay = {
  /** Lignes refermées (ou trouvées déjà refermées, leur état d'avant reposé). */
  readonly closed: number;
  /** Entrées gardées pour le passage suivant : relecture ou fermeture en panne. */
  readonly kept: number;
  /** Entrées soldées sans fermeture : la personne est membre, ou c'est le créateur. */
  readonly dropped: number;
};

type ReplayPrisma = Pick<PrismaClient, 'participant' | 'communityMember'>;

type Verdict = 'closed' | 'kept' | 'dropped';

/** `true` membre, `false` non, `null` illisible — jamais deviné. */
async function isMemberNow(prisma: ReplayPrisma, missed: MissedSalonWithdrawal): Promise<boolean | null> {
  try {
    const row = await prisma.communityMember.findFirst({
      where: { communityId: missed.communityId, userId: missed.userId, isActive: true },
      select: { id: true },
    });
    return row !== null;
  } catch (error) {
    logger.warn('membership unreadable, missed salon withdrawal kept', { conversationId: missed.conversationId, error });
    return null;
  }
}

async function replayOne(prisma: ReplayPrisma, backlog: SalonWithdrawalBacklog, missed: MissedSalonWithdrawal): Promise<Verdict> {
  if (missed.userId === missed.createdBy) {
    await backlog.settle(missed.participantId);
    return 'dropped';
  }
  const member = await isMemberNow(prisma, missed);
  if (member === null) return 'kept';
  if (member) {
    await backlog.settle(missed.participantId);
    return 'dropped';
  }
  try {
    await closeSalonEntry(prisma, missed);
  } catch (error) {
    logger.warn('missed salon withdrawal failed again, kept for the next sweep', { conversationId: missed.conversationId, error });
    return 'kept';
  }
  invalidateParticipantLookup(missed.participantId, missed.conversationId);
  await backlog.settle(missed.participantId);
  return 'closed';
}

/**
 * #20950 — LE REJEU des fermetures d'entrée manquées.
 *
 * Chaque entrée est une décision DÉJÀ prise : la porte a démenti l'entrée et
 * n'a pas pu refermer la ligne. Le rejeu la refait telle quelle (même date de
 * départ, même état d'avant, même empreinte), sauf si la personne est devenue
 * membre entre-temps — une invitation légitime l'a fait entrer, sa ligne
 * reste. Une relecture qui lève ne décide rien : l'entrée attend le passage
 * suivant. Aucune annonce : l'entrée démentie n'a jamais été annoncée.
 *
 * Ne touche que les lignes que la passerelle sait avoir ratées — pas les
 * occupants hérités d'avant #16723, dont le sort attend le porteur (#20889).
 * Ne rejette jamais.
 */
export async function replayMissedSalonWithdrawals(
  prisma: ReplayPrisma,
  options: { readonly now: Date; readonly backlog?: SalonWithdrawalBacklog; readonly take?: number },
): Promise<SalonWithdrawalReplay> {
  const backlog = options.backlog ?? salonWithdrawalBacklog();
  const counts = { closed: 0, kept: 0, dropped: 0 };
  try {
    const pending = await backlog.pending(options.take ?? SALON_WITHDRAWAL_REPLAY_BATCH);
    for (const missed of pending) {
      counts[await replayOne(prisma, backlog, missed)] += 1;
    }
  } catch (error) {
    logger.error('missed salon withdrawals replay failed', { error });
  }
  if (counts.closed + counts.kept + counts.dropped > 0) {
    logger.info('missed salon withdrawals replayed', { ...counts, at: options.now.toISOString() });
  }
  return counts;
}
