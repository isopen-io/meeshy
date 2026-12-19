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

/** Une pièce déclarée `voicemail` à l'upload, et l'appel qu'elle DEMANDE. */
export type VoicemailCandidate = {
  readonly id: string;
  readonly voicemailCallId: string | null;
};

export type VoicemailSettlementInput = {
  readonly messageId: string;
  readonly conversationId: string;
  /** `Message.senderId` : un `Participant.id`. */
  readonly senderParticipantId: string;
  readonly now: Date;
  /**
   * Les candidates, telles que `neutralizeVoicemailCandidates` les a lues AVANT
   * la liaison (#21241). Le jugement ne les RELIT pas : elles ne portent plus
   * leur demande en base, puisqu'elles y sont au défaut sûr.
   *
   * Un appelant qui oublie la neutralisation passe donc une liste VIDE, et
   * aucune messagerie n'est admise : la feature se perd BRUYAMMENT au lieu de
   * rouvrir la fenêtre en silence.
   */
  readonly candidates: readonly VoicemailCandidate[];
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
 * AVANT LA LIAISON : les candidates, ramenées au DÉFAUT SÛR (#21241).
 *
 * Une pièce déclarée `voicemail` à l'upload porte la nature et l'appel que
 * l'EXPÉDITEUR a demandés. Liée telle quelle, elle était lisible — `audioKind:
 * 'voicemail'` et un `voicemailCallId` choisi par lui, donc un identifiant qui
 * NOMME un appel — pendant toute la fenêtre entre la liaison et le jugement,
 * et aucun événement ne corrigeait ensuite le cache du client.
 *
 * On écrit donc le défaut sûr d'abord, et on garde la demande EN MÉMOIRE pour
 * la rendre au jugement, qui promeut la seule admise. Pendant la fenêtre, une
 * lecture voit `voice` parce que c'est l'état écrit.
 *
 * `...unsetOrNull('messageId')` est la clause que la LIAISON applique
 * elle-même (`AttachmentService.associateAttachmentsToMessage`) : cette
 * écriture ne peut donc atteindre qu'une pièce non encore liée. Et
 * l'appartenance des `attachmentIds` à l'expéditeur est déjà validée en amont,
 * sur les DEUX transports (`attachmentSendAdmission`, #6870), avant même que
 * le message soit créé.
 *
 * NE LÈVE JAMAIS, et sa dégradation est MONOTONE : en échec, elle rend quand
 * même les candidates, donc on retombe exactement sur le comportement d'avant
 * ce lot — fenêtre comprise. Rendre `[]` serait pire : plus aucune messagerie
 * ne serait admise, donc un accroc transformerait une messagerie légitime en
 * vocal ordinaire.
 */
export async function neutralizeVoicemailCandidates(
  prisma: Pick<PrismaClient, 'messageAttachment'>,
  input: { readonly attachmentIds: readonly string[] },
): Promise<readonly VoicemailCandidate[]> {
  if (input.attachmentIds.length === 0) return [];
  const scope = {
    id: { in: [...input.attachmentIds] },
    audioKind: 'voicemail',
    ...unsetOrNull('messageId'),
  };
  const candidates: VoicemailCandidate[] = await prisma.messageAttachment
    .findMany({ where: scope, select: { id: true, voicemailCallId: true }, orderBy: MESSAGE_ATTACHMENT_ORDER })
    .catch((error: unknown) => {
      logger.warn('voicemail_candidates_unreadable', { error: error instanceof Error ? error.message : String(error) });
      return [] as VoicemailCandidate[];
    });
  if (candidates.length === 0) return [];
  await prisma.messageAttachment
    .updateMany({ where: scope, data: DEMOTED })
    .catch((error: unknown) =>
      logger.warn('voicemail_neutralization_failed', { error: error instanceof Error ? error.message : String(error) }),
    );
  return candidates;
}

/**
 * Juge, à la liaison, les pièces d'un message déclarées `voicemail` (#21180).
 *
 * La déclaration de l'upload n'est qu'une demande : une messagerie n'est
 * rattachée que si `voicemailRefusal` l'admet ET que l'appel n'en porte pas
 * déjà une (réservation conditionnelle sur `CallSession.voicemailMessageId`,
 * que deux envois concurrents ne gagnent pas tous deux ; une liaison rejouée du
 * même message la garde). Une seule par message, la première du composeur.
 * Toute autre pièce `voicemail` RESTE un vocal ordinaire — sans écriture, elles
 * y sont déjà (#21241) : l'envoi n'est jamais refusé, et un échec du jugement
 * n'a rien à défaire. Ne lit que des métadonnées, jamais le contenu (E2EE compris).
 */
export async function settleVoicemailAttachments(
  prisma: VoicemailAdmissionPrisma,
  input: VoicemailSettlementInput,
): Promise<VoicemailSettlement> {
  return settle(prisma, input).catch((error: unknown) => {
    // Plus RIEN à rétrograder (#21241) : la seule écriture qui rende une pièce
    // lisible comme messagerie est la promotion, et elle est la dernière
    // instruction du chemin admis. Un échec laisse donc tout au défaut sûr,
    // là où l'ancienne forme devait réparer ce qu'elle avait déjà publié — et
    // son `catch` de repli pouvait échouer à son tour, laissant la pièce
    // promue à tort.
    logger.warn('voicemail_settlement_failed', { messageId: input.messageId, error: error instanceof Error ? error.message : String(error) });
    return NO_VOICEMAIL;
  });
}

async function settle(prisma: VoicemailAdmissionPrisma, input: VoicemailSettlementInput): Promise<VoicemailSettlement> {
  const pieces = input.candidates;
  if (pieces.length === 0) return NO_VOICEMAIL;
  const [candidate, ...extra] = pieces;
  const refusal: SettlementRefusal | null = await refusalFor(prisma, input, candidate.voicemailCallId ?? null).catch(failClosed);
  // `demoted` NOMME ce qui RESTE un vocal ordinaire, et plus rien n'est à
  // écrire pour cela (#21241) : les candidates sont au défaut sûr depuis
  // `neutralizeVoicemailCandidates`, donc une rétrogradation est un no-op par
  // CONSTRUCTION. L'ensemble rendu est le même qu'avant le lot.
  const demoted = [...(refusal ? [candidate.id] : []), ...extra.map((piece) => piece.id)];
  if (refusal) {
    logger.info('voicemail_demoted', { messageId: input.messageId, reason: refusal });
    return { admittedCallId: null, demoted };
  }
  const admittedCallId = candidate.voicemailCallId ?? null;
  // LA PROMOTION, seule écriture qui rende une pièce lisible comme messagerie,
  // et elle est scopée par `messageId` — la liaison a eu lieu. Si elle échoue,
  // la pièce reste `voice` et l'appel est réservé à CE message : un rejeu du
  // même `messageId` repasse par la branche `replayed` et promeut.
  await prisma.messageAttachment.updateMany({
    where: { id: candidate.id, messageId: input.messageId },
    data: { audioKind: 'voicemail', voicemailCallId: admittedCallId },
  });
  return { admittedCallId, demoted };
}
