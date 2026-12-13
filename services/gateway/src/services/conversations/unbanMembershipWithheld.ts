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
 */
export async function withheldByConversationClosedAfterWrite(
  prisma: Pick<PrismaClient, 'conversation' | 'participant'>,
  returned: ReturnedMembership,
): Promise<MembershipWithheld | null> {
  const verdict = await prisma.conversation
    .findUnique({ where: { id: returned.conversationId }, select: { isActive: true, deletedAt: true } })
    .then(
      (conversation) => (conversationIsClosed(conversation) ? MEMBERSHIP_WITHHELD_CODES.CONVERSATION_CLOSED : null),
      (error: unknown) => {
        logger.warn('unban: conversation unreadable after write, membership withheld', { conversationId: returned.conversationId, error });
        return MEMBERSHIP_WITHHELD_CODES.CONVERSATION_STATE_UNVERIFIABLE;
      },
    );
  if (!verdict) return null;
  try {
    await prisma.participant.updateMany({
      where: { id: returned.participantId, isActive: true },
      data: { isActive: false, leftAt: returned.leftAtBefore },
    });
  } catch (error) {
    logger.error('unban: returned membership in a closed conversation could not be withdrawn', { conversationId: returned.conversationId, error });
  }
  invalidateParticipantLookup(returned.participantId, returned.conversationId);
  return membershipWithheld(verdict);
}
