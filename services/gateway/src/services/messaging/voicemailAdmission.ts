import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { voicemailRefusal, type VoicemailRefusal } from '@meeshy/shared/utils/voicemail';
import { unsetOrNull } from '../../utils/prisma-unset';
import { MESSAGE_ATTACHMENT_ORDER } from '../attachments/attachmentOrder';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'voicemailAdmission' });

export type VoicemailAdmissionPrisma = Pick<PrismaClient, 'messageAttachment' | 'participant' | 'conversation' | 'callSession'>;

export type VoicemailSettlement = {
  readonly admittedCallId: string | null;
  readonly demoted: readonly string[];
};

export type VoicemailSettlementInput = {
  readonly messageId: string;
  readonly conversationId: string;
  /** `Message.senderId` : un `Participant.id`. */
  readonly senderParticipantId: string;
  readonly now: Date;
};

const CALL_FACTS_SELECT = {
  conversationId: true,
  initiatorId: true,
  mode: true,
  status: true,
  endReason: true,
  answeredAt: true,
  startedAt: true,
  endedAt: true,
  voicemailMessageId: true,
} as const;

const NO_VOICEMAIL: VoicemailSettlement = { admittedCallId: null, demoted: [] };

const DEMOTED = { audioKind: 'voice', voicemailCallId: null } as const;

type SettlementRefusal = VoicemailRefusal | 'admission-failed';

const failClosed = (error: unknown): SettlementRefusal => {
  logger.warn('voicemail_admission_failed', { error: error instanceof Error ? error.message : String(error) });
  return 'admission-failed';
};

async function refusalFor(
  prisma: VoicemailAdmissionPrisma,
  input: VoicemailSettlementInput,
  callId: string | null,
): Promise<VoicemailRefusal | null> {
  if (!callId) return 'unknown-call';
  const [call, sender, conversation] = await Promise.all([
    prisma.callSession.findUnique({ where: { id: callId }, select: CALL_FACTS_SELECT }),
    prisma.participant.findUnique({ where: { id: input.senderParticipantId }, select: { userId: true } }),
    prisma.conversation.findUnique({ where: { id: input.conversationId }, select: { type: true } }),
  ]);
  const replayed = call?.voicemailMessageId === input.messageId;
  const refusal = voicemailRefusal({
    call: call ? { ...call, mode: String(call.mode), status: String(call.status), endReason: call.endReason ?? null, voicemailMessageId: replayed ? null : call.voicemailMessageId ?? null } : null,
    conversationId: input.conversationId,
    conversationType: conversation?.type ?? null,
    senderUserId: sender?.userId ?? null,
    now: input.now,
  });
  if (refusal) return refusal;
  if (replayed) return null;
  const claimed = await prisma.callSession.updateMany({
    where: { id: callId, ...unsetOrNull('voicemailMessageId') },
    data: { voicemailMessageId: input.messageId },
  });
  return claimed.count === 1 ? null : 'already-left';
}

/**
 * Juge, à la liaison, les pièces d'un message déclarées `voicemail` (#21180).
 *
 * La déclaration de l'upload n'est qu'une demande : une messagerie n'est
 * rattachée que si `voicemailRefusal` l'admet ET que l'appel n'en porte pas
 * déjà une (réservation conditionnelle sur `CallSession.voicemailMessageId`,
 * que deux envois concurrents ne gagnent pas tous deux ; une liaison rejouée du
 * même message la garde). Une seule par message, la première du composeur.
 * Toute autre pièce `voicemail` redevient un vocal ordinaire : l'envoi n'est
 * jamais refusé, et un échec de la liaison elle-même rétrograde toutes les
 * messageries du message. Ne lit que des métadonnées, jamais le contenu (E2EE compris).
 */
export async function settleVoicemailAttachments(
  prisma: VoicemailAdmissionPrisma,
  input: VoicemailSettlementInput,
): Promise<VoicemailSettlement> {
  return settle(prisma, input).catch(async (error: unknown) => {
    logger.warn('voicemail_settlement_failed', { messageId: input.messageId, error: error instanceof Error ? error.message : String(error) });
    await prisma.messageAttachment
      .updateMany({ where: { messageId: input.messageId, audioKind: 'voicemail' }, data: DEMOTED })
      .catch(() => logger.error('voicemail_demotion_failed', { messageId: input.messageId }));
    return NO_VOICEMAIL;
  });
}

async function settle(prisma: VoicemailAdmissionPrisma, input: VoicemailSettlementInput): Promise<VoicemailSettlement> {
  const pieces = await prisma.messageAttachment.findMany({
    where: { messageId: input.messageId, audioKind: 'voicemail' },
    select: { id: true, voicemailCallId: true },
    orderBy: MESSAGE_ATTACHMENT_ORDER,
  });
  if (pieces.length === 0) return NO_VOICEMAIL;
  const [candidate, ...extra] = pieces;
  const refusal: SettlementRefusal | null = await refusalFor(prisma, input, candidate.voicemailCallId ?? null).catch(failClosed);
  const demoted = [...(refusal ? [candidate.id] : []), ...extra.map((piece) => piece.id)];
  if (demoted.length > 0) {
    await prisma.messageAttachment.updateMany({
      where: { id: { in: demoted }, messageId: input.messageId },
      data: DEMOTED,
    });
  }
  if (refusal) logger.info('voicemail_demoted', { messageId: input.messageId, reason: refusal });
  return { admittedCallId: refusal ? null : candidate.voicemailCallId ?? null, demoted };
}
