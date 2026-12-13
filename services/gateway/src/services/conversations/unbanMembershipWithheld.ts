import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  MEMBERSHIP_WITHHELD_CODES,
  MEMBERSHIP_WITHHELD_MESSAGES,
  type MembershipWithheldCode,
} from '@meeshy/shared/types/membership-withheld';
import { invalidateParticipantLookup } from '../../utils/participant-lookup-cache';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import type { CommunityAdmission } from './communityMembershipSync';
import type { NewMemberRefusalCode } from './newMemberAdmission';
import type { SalonEntryCheck } from './salonEntryConfirmation';
import { CONVERSATION_CLOSED_GUARD, salonWithdrawalBacklog } from './salonWithdrawalBacklog';

const logger = enhancedLogger.child({ module: 'UnbanMembershipWithheld' });

/**
 * POURQUOI UNE LEVÉE DE BANNISSEMENT NE REND PAS L'APPARTENANCE (#23621, #23654).
 *
 * Chaque loi qui retient l'appartenance a son code servi : la paire du
 * tête-à-tête (ses codes d'origine), la conversation close, la communauté qui
 * refuse, le budget des ajouts, l'adhésion qui lève, le retrait concurrent, et
 * les relectures d'après écriture en panne (fail-closed). Une seule fabrique
 * pose la phrase, celle de `@meeshy/shared`.
 */
export type MembershipWithheld = {
  readonly code: NewMemberRefusalCode | MembershipWithheldCode;
  readonly message: string;
  readonly existingConversationId?: string;
  /** Pour `COMMUNITY_ADDITION_BUDGET_EXCEEDED` : dans combien de secondes réessayer. */
  readonly retryAfter?: number;
};

export const membershipWithheld = (
  code: MembershipWithheldCode,
  extra: { readonly retryAfter?: number } = {},
): MembershipWithheld => ({
  code,
  message: MEMBERSHIP_WITHHELD_MESSAGES[code],
  ...(extra.retryAfter !== undefined ? { retryAfter: extra.retryAfter } : {}),
});

/** Le refus de la communauté (`planSalonEntry`) ou du budget, quand l'un d'eux a retenu le salon. */
export function communityWithheld(admission: CommunityAdmission, throttledRetryAfter: number | null): MembershipWithheld | null {
  if (admission.kind === 'refused') {
    return membershipWithheld(
      admission.reason === 'invite-forbidden'
        ? MEMBERSHIP_WITHHELD_CODES.COMMUNITY_INVITE_FORBIDDEN
        : MEMBERSHIP_WITHHELD_CODES.COMMUNITY_PARTICIPANT_NOT_ADDABLE,
    );
  }
  if (throttledRetryAfter !== null) {
    return membershipWithheld(MEMBERSHIP_WITHHELD_CODES.COMMUNITY_ADDITION_BUDGET_EXCEEDED, { retryAfter: throttledRetryAfter });
  }
  return null;
}

/** Ce que l'écriture de l'adhésion ou la revérification d'après écriture a retenu. */
export function salonEntryWithheld(outcome: SalonEntryCheck | 'admission-failed'): MembershipWithheld | null {
  switch (outcome) {
    case 'confirmed': return null;
    case 'admission-failed': return membershipWithheld(MEMBERSHIP_WITHHELD_CODES.COMMUNITY_ADMISSION_FAILED);
    case 'withdrawn': return membershipWithheld(MEMBERSHIP_WITHHELD_CODES.COMMUNITY_MEMBERSHIP_WITHDRAWN);
    case 'unverifiable': return membershipWithheld(MEMBERSHIP_WITHHELD_CODES.COMMUNITY_MEMBERSHIP_UNVERIFIABLE);
  }
}

/** Fail-closed, comme `restore-for-me` : seule une conversation qui se DIT active est ouverte. */
export const conversationIsClosed = (conversation: { readonly isActive: boolean; readonly deletedAt: Date | null } | null | undefined): boolean =>
  !conversation || conversation.isActive !== true || !!conversation.deletedAt;

export type ReturnedMembership = {
  readonly conversationId: string;
  readonly participantId: string;
  /** Nul pour un invité de lien : le rattrapage le désigne alors par sa ligne. */
  readonly userId: string | null;
  /** L'instant de la levée : l'âge de rétention du rattrapage se compte depuis lui. */
  readonly now: Date;
  /** Le `leftAt` d'avant la levée : la ligne y retourne si la conversation s'est close entre-temps. */
  readonly leftAtBefore: Date | null;
};

/**
 * LA CLÔTURE CONCURRENTE (#23654). La levée lit la conversation ouverte, puis
 * écrit la ligne active ; une clôture commise entre les deux laissait une
 * appartenance rendue dans un fil clos. La conversation se RELIT après
 * l'écriture — de deux écritures croisées, l'une des lectures voit l'autre —
 * et une conversation close (ou illisible : fail-closed) referme la ligne à son
 * état d'avant, avant toute annonce. Même patron que `checkSalonEntry`.
 *
 * Ne rejette jamais : le bannissement est déjà levé, une panne ne doit pas le
 * rendre en 500 sur un geste que le modérateur ne pourrait plus rejouer.
 *
 * #23697 — la fermeture qui lève ne s'avale plus : la ligne restait active
 * dans un fil clos, et rien ne la rattrapait. Elle s'inscrit au registre des
 * fermetures manquées que le balayage horaire rejoue déjà pour les salons
 * (`replayMissedSalonWithdrawals`), sous sa propre garde : la conversation
 * est-elle TOUJOURS close au moment du rejeu ?
 */
export async function withheldByConversationClosedAfterWrite(
  prisma: Pick<PrismaClient, 'conversation' | 'participant'>,
  returned: ReturnedMembership,
): Promise<MembershipWithheld | null> {
  type Reread = { readonly verdict: MembershipWithheldCode | null; readonly closure?: ClosureSeen };
  const { verdict, closure } = await prisma.conversation
    .findUnique({ where: { id: returned.conversationId }, select: { isActive: true, deletedAt: true, closedAt: true } })
    .then(
      (conversation): Reread => (conversationIsClosed(conversation)
        ? { verdict: MEMBERSHIP_WITHHELD_CODES.CONVERSATION_CLOSED, closure: closureSeen(conversation) }
        : { verdict: null }),
      (error: unknown): Reread => {
        logger.warn('unban: conversation unreadable after write, membership withheld', { conversationId: returned.conversationId, error });
        return { verdict: MEMBERSHIP_WITHHELD_CODES.CONVERSATION_STATE_UNVERIFIABLE };
      },
    );
  if (!verdict) return null;
  try {
    await prisma.participant.updateMany({
      where: { id: returned.participantId, isActive: true },
      data: { isActive: false, leftAt: returned.leftAtBefore },
    });
  } catch (error) {
    logger.error('unban: returned membership in a closed conversation could not be withdrawn, kept for the next sweep', { conversationId: returned.conversationId, error });
    await recordMissedClosedWithdrawal(returned, closure);
  }
  invalidateParticipantLookup(returned.participantId, returned.conversationId);
  return membershipWithheld(verdict);
}

/**
 * LA CLÔTURE VUE (audit #23697, M1). Le rejeu ne referme la ligne que si le fil
 * est clos par CETTE clôture : rouvert puis refermé entre-temps, la personne a
 * pu y revenir légitimement, et la refermer en reposant le `leftAt` d'avant le
 * bannissement l'exclurait seule, antidatée. Chaque clôture pose un `closedAt`
 * neuf (`core-lifecycle`, `leave`, `delete-for-me`, `obsoleteConversation`).
 * Une conversation introuvable n'a rien à comparer.
 */
export type ClosureSeen = { readonly closedAt: Date | null };

const closureSeen = (conversation: { readonly closedAt?: Date | null } | null): ClosureSeen | undefined =>
  conversation ? { closedAt: conversation.closedAt ?? null } : undefined;

async function recordMissedClosedWithdrawal(returned: ReturnedMembership, closure: ClosureSeen | undefined): Promise<void> {
  try {
    await salonWithdrawalBacklog().record({
      guard: CONVERSATION_CLOSED_GUARD,
      participantId: returned.participantId,
      conversationId: returned.conversationId,
      userId: returned.userId,
      now: returned.now,
      withdrawTo: { leftAt: returned.leftAtBefore },
      ...(closure ? { closure } : {}),
    });
  } catch (error) {
    logger.error('missed closed-conversation withdrawal could not be recorded', { conversationId: returned.conversationId, error });
  }
}
