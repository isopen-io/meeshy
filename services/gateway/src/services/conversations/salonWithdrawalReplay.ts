import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { invalidateParticipantLookup } from '../../utils/participant-lookup-cache';
import { endConversationMembership } from '../../socketio/endConversationMembership';
import { arrivalFingerprint } from './salonEntryConfirmation';
import { loadSalonCommunity } from './communityMembershipSync';
import type { SalonExitDeps } from './communitySalonExit';
import { salonWithdrawalBacklog, type PendingSalonWithdrawal, type SalonWithdrawalBacklog } from './salonWithdrawalBacklog';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'SalonWithdrawalReplay' });

/** Les fermetures manquées rejouées par passe du balayage horaire. */
export const SALON_WITHDRAWAL_REPLAY_BATCH = 200;

/** La passe tient la main au plus ce temps, toutes instances confondues. */
export const SALON_WITHDRAWAL_REPLAY_LOCK_SECONDS = 300;

export type SalonWithdrawalReplay = {
  /** Lignes refermées par ce rejeu. */
  readonly closed: number;
  /** Entrées gardées pour le passage suivant : relecture ou fermeture en panne. */
  readonly kept: number;
  /** Entrées soldées sans fermeture : la garde ne s'applique plus, ou la ligne est déjà fermée. */
  readonly dropped: number;
};

type ReplayPrisma = Pick<PrismaClient, 'participant' | 'communityMember' | 'community' | 'conversation'>;

export type SalonWithdrawalReplayDeps = {
  readonly prisma: ReplayPrisma;
  readonly socketIOHandler?: SalonExitDeps['socketIOHandler'];
};

type Verdict = 'closed' | 'kept' | 'dropped';

/**
 * La garde, RELUE à la date du rejeu : le salon est-il toujours dans la même
 * communauté, toujours gardée (privée, ou désactivée), la personne n'en est-elle
 * ni le créateur ni un membre ? `null` quand une lecture lève — rien n'est décidé.
 */
async function stillRefused(prisma: ReplayPrisma, missed: PendingSalonWithdrawal): Promise<boolean | null> {
  try {
    const salon = await prisma.conversation.findFirst({ where: { id: missed.conversationId }, select: { communityId: true } });
    if (!salon || salon.communityId !== missed.communityId) return false;
    const community = await loadSalonCommunity(prisma, { communityId: salon.communityId, actorId: missed.userId });
    if (!community || community.createdBy === missed.userId) return false;
    const member = await prisma.communityMember.findFirst({
      where: { communityId: missed.communityId, userId: missed.userId, isActive: true },
      select: { id: true },
    });
    return member === null;
  } catch (error) {
    logger.warn('salon guard unreadable, missed salon withdrawal kept', { conversationId: missed.conversationId, error });
    return null;
  }
}

/**
 * La fermeture rejouée. Le passage inscrit (son empreinte) rend son état d'avant ;
 * une ligne active d'un AUTRE passage n'a, la garde relue, pas plus le droit
 * d'être là, et se ferme à la date du rejeu sans rien reposer d'un passage qui
 * n'est pas le sien. Une ligne déjà fermée n'est jamais réécrite : une heure plus
 * tard, deux passages de même empreinte ne se distinguent plus, et l'état
 * d'avant de T0 écraserait celui d'un passage légitime survenu entre-temps.
 */
async function closeMissed(prisma: ReplayPrisma, missed: PendingSalonWithdrawal, now: Date): Promise<boolean> {
  const thisPassage = await prisma.participant.updateMany({
    where: { id: missed.participantId, isActive: true, ...arrivalFingerprint(missed.wrote) },
    data: { ...(missed.withdrawTo ?? { leftAt: missed.now }), isActive: false },
  });
  if (thisPassage.count > 0) return true;
  const anotherPassage = await prisma.participant.updateMany({
    where: { id: missed.participantId, isActive: true },
    data: { leftAt: now, isActive: false },
  });
  return anotherPassage.count > 0;
}

async function replayOne(
  deps: SalonWithdrawalReplayDeps,
  backlog: SalonWithdrawalBacklog,
  missed: PendingSalonWithdrawal,
  now: Date,
): Promise<Verdict> {
  const refused = await stillRefused(deps.prisma, missed);
  if (refused === null) return 'kept';
  if (!refused) {
    await backlog.settle(missed);
    return 'dropped';
  }
  let closed: boolean;
  try {
    closed = await closeMissed(deps.prisma, missed, now);
  } catch (error) {
    logger.warn('missed salon withdrawal failed again, kept for the next sweep', { conversationId: missed.conversationId, error });
    return 'kept';
  }
  invalidateParticipantLookup(missed.participantId, missed.conversationId);
  await backlog.settle(missed);
  if (!closed) return 'dropped';
  await endMembership(deps, missed);
  return 'closed';
}

/**
 * Une heure a pu passer : la ligne active a pu faire rejoindre la room, ouvrir
 * un partage de position, un appel. La fermeture en base ne les éteint pas —
 * la sortie de salon des anciens membres non plus ne s'en contente pas.
 */
async function endMembership(deps: SalonWithdrawalReplayDeps, missed: PendingSalonWithdrawal): Promise<void> {
  try {
    const manager = deps.socketIOHandler?.getManager();
    await endConversationMembership({ io: manager?.getIO(), manager, conversationId: missed.conversationId, userId: missed.userId });
  } catch (error) {
    logger.warn('replayed salon withdrawal closed in base, live membership not ended', { conversationId: missed.conversationId, error });
  }
}

/**
 * #20950 — LE REJEU des fermetures d'entrée manquées.
 *
 * Chaque entrée est une décision prise des minutes ou des heures plus tôt : la
 * porte a démenti l'entrée et n'a pas pu refermer la ligne. Le rejeu RELIT la
 * garde avant de l'appliquer (`stillRefused`), referme, puis met fin à ce que
 * la ligne active a permis en direct. Une lecture qui lève ne décide rien.
 * Une passe à la fois, toutes instances confondues (`claimPass`).
 *
 * Ne touche que les lignes que la passerelle sait avoir ratées — pas les
 * occupants hérités d'avant #16723, dont le sort attend le porteur (#20889).
 * Ne rejette jamais.
 */
export async function replayMissedSalonWithdrawals(
  deps: SalonWithdrawalReplayDeps,
  options: { readonly now: Date; readonly backlog?: SalonWithdrawalBacklog; readonly take?: number },
): Promise<SalonWithdrawalReplay> {
  const backlog = options.backlog ?? salonWithdrawalBacklog();
  const counts = { closed: 0, kept: 0, dropped: 0 };
  try {
    if (!(await backlog.claimPass(SALON_WITHDRAWAL_REPLAY_LOCK_SECONDS))) return counts;
    const pending = await backlog.pending(options.take ?? SALON_WITHDRAWAL_REPLAY_BATCH, options.now);
    for (const missed of pending) {
      counts[await replayOne(deps, backlog, missed, options.now)] += 1;
    }
  } catch (error) {
    logger.error('missed salon withdrawals replay failed', { error });
  }
  if (counts.closed + counts.kept + counts.dropped > 0) {
    logger.info('missed salon withdrawals replayed', { ...counts, at: options.now.toISOString() });
  }
  return counts;
}
