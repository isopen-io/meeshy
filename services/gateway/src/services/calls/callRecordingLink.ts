import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { callSummaryClientMessageId } from '@meeshy/shared/utils/call-summary';
import { mayLinkRecording } from '@meeshy/shared/utils/call-recording-consent';
import { isWithinMessageLifetime, MESSAGE_LIFETIME_SELECT, messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import { callRecordingKindOf, type CallRecordingKind } from '@meeshy/shared/types/call-recording';
import { unsetOrNull } from '../../utils/prisma-unset';
import { CALL_SUMMARY_MESSAGE_INCLUDE } from '../CallService';
import { lifetimeAtRewrite, type LifetimeAtSendDb } from '../messaging/messageLifetime';
import { OPEN_RECORDING } from './callRecordingRepository';
import { E2EE_RECORDING_REFUSED } from '@meeshy/shared/types/call-recording';
import { toConsentState } from './callRecording';
import { callRegimeOf } from './callRegime';
import { isLiveCallBubble } from './callSummaryFacts';

/**
 * Le fichier d'un enregistrement rejoint la BULLE de son appel (#8064).
 *
 * Seul l'enregistreur d'un enregistrement réellement DÉMARRÉ (consenti par
 * tous) peut y lier un fichier, une seule fois, et seulement un fichier audio
 * (ou vidéo, pour un enregistrement vidéo — #8437) qu'il a lui-même téléversé et qui n'appartient encore à aucun message. Un
 * fichier d'un autre utilisateur répond « introuvable » — la route ne dit pas
 * qu'il existe.
 *
 * Dans une conversation chiffrée de bout en bout, ou dont le régime ne se lit
 * pas, rien ne se lie (#12963) : le fichier déjà déposé en clair est EFFACÉ par
 * `discardUpload`, et l'appelant reçoit un 403 — jamais un 409, qu'iOS rejoue en
 * attendant la bulle.
 *
 * Une bulle supprimée, ou arrivée à échéance (#26334), ne se rouvre pas : le
 * fichier déposé, que plus rien ne servirait, est effacé de même, et l'appelant
 * reçoit un 404. Une bulle vivante repart au contraire de l'instant où son
 * enregistrement la rejoint : il s'écoute la durée entière.
 */

export type LinkCallRecordingInput = {
  readonly userId: string;
  readonly callId: string;
  readonly recordingId: string;
  readonly attachmentId: string;
};

export type CallSummaryMessage = Prisma.MessageGetPayload<{ include: typeof CALL_SUMMARY_MESSAGE_INCLUDE }>;

export type LinkCallRecordingFailure = {
  readonly kind: 'refused';
  readonly status: 403 | 404 | 409 | 415;
  readonly code:
    | 'RECORDING_NOT_FOUND'
    | 'NOT_THE_RECORDER'
    | 'RECORDING_NEVER_STARTED'
    | 'RECORDING_ALREADY_LINKED'
    | 'ATTACHMENT_NOT_FOUND'
    | 'ATTACHMENT_ALREADY_ATTACHED'
    | 'ATTACHMENT_NOT_AUDIO'
    | 'ATTACHMENT_NOT_RECORDING_MEDIA'
    | 'CALL_BUBBLE_MISSING'
    | 'CALL_BUBBLE_GONE'
    | typeof E2EE_RECORDING_REFUSED;
};

export type LinkCallRecordingSuccess = {
  readonly kind: 'linked';
  readonly message: CallSummaryMessage;
  readonly conversationId: string;
  readonly consentedUserIds: readonly string[];
  readonly recordingKind: CallRecordingKind;
  readonly mediaKind: CallRecordingKind;
};

export type LinkCallRecordingResult = LinkCallRecordingSuccess | LinkCallRecordingFailure;

type LinkPrisma = LifetimeAtSendDb & Pick<PrismaClient, 'callRecording' | 'messageAttachment' | 'callSession' | 'message'>;

const fail = (status: LinkCallRecordingFailure['status'], code: LinkCallRecordingFailure['code']): LinkCallRecordingFailure => ({
  kind: 'refused',
  status,
  code,
});

const FREE_ATTACHMENT: Prisma.MessageAttachmentWhereInput = {
  OR: [{ messageId: null }, { messageId: { isSet: false } }],
};

/**
 * Le fichier doit être ce que TOUS ont accepté (#8437) : un accord pour de
 * l'audio seul ne reçoit jamais de vidéo. Un enregistrement vidéo accepte aussi
 * un fichier audio — l'appareil qui ne sait pas composer l'image se rabat sur
 * le son, ce qui reste en deçà de l'accord.
 */
const recordingMediaRefusal = (
  kind: CallRecordingKind,
  mimeType: string,
): LinkCallRecordingFailure | null => {
  if (mimeType.startsWith('audio/')) return null;
  if (kind === 'audio') return fail(415, 'ATTACHMENT_NOT_AUDIO');
  return mimeType.startsWith('video/') ? null : fail(415, 'ATTACHMENT_NOT_RECORDING_MEDIA');
};

const UNLINKED_RECORDING: Prisma.CallRecordingWhereInput = {
  OR: [{ attachmentId: null }, { attachmentId: { isSet: false } }],
};

const BUBBLE_SELECT = { id: true, senderId: true, metadata: true, deletedAt: true, ...MESSAGE_LIFETIME_SELECT } as const satisfies Prisma.MessageSelect;

type CallBubble = Prisma.MessageGetPayload<{ select: typeof BUBBLE_SELECT }>;

/** L'échéance que l'enregistrement donne au résumé ; `null` quand rien ne change, dont tant que l'appel vit. */
async function lifetimeWithRecording(prisma: LinkPrisma, conversationId: string, bubble: CallBubble, now: Date) {
  if (isLiveCallBubble(bubble.metadata)) return null;
  const lifetime = await lifetimeAtRewrite(prisma, { conversationId, senderId: bubble.senderId, now });
  return lifetime.lifetimeEndsAt == null && bubble.lifetimeEndsAt == null ? null : lifetime;
}

export async function linkCallRecording(
  prisma: LinkPrisma,
  input: LinkCallRecordingInput,
  now: Date = new Date(),
  discardUpload: (attachmentId: string) => Promise<void> = async () => undefined,
): Promise<LinkCallRecordingResult> {
  const recording = await prisma.callRecording.findUnique({ where: { id: input.recordingId } });
  if (!recording || recording.callSessionId !== input.callId) return fail(404, 'RECORDING_NOT_FOUND');
  const state = {
    ...toConsentState({
      ...recording,
      kind: callRecordingKindOf(recording.kind),
      startedAt: recording.startedAt ?? null,
      stoppedAt: recording.stoppedAt ?? null,
      stopReason: recording.stopReason ?? null,
      attachmentId: recording.attachmentId ?? null,
    }),
    attachmentId: recording.attachmentId ?? null,
  };
  if (!mayLinkRecording(state, input.userId)) {
    if (recording.requesterId !== input.userId) return fail(403, 'NOT_THE_RECORDER');
    if (!recording.startedAt) return fail(409, 'RECORDING_NEVER_STARTED');
    return fail(409, 'RECORDING_ALREADY_LINKED');
  }

  const attachment = await prisma.messageAttachment.findUnique({
    where: { id: input.attachmentId },
    select: { uploadedBy: true, messageId: true, mimeType: true },
  });
  if (!attachment || attachment.uploadedBy !== input.userId) return fail(404, 'ATTACHMENT_NOT_FOUND');
  if (attachment.messageId) return fail(409, 'ATTACHMENT_ALREADY_ATTACHED');

  const call = await prisma.callSession.findUnique({
    where: { id: input.callId },
    select: { conversationId: true, conversation: { select: { encryptionMode: true } } },
  });
  if (!call) return fail(404, 'RECORDING_NOT_FOUND');
  if (callRegimeOf(call.conversation?.encryptionMode) !== 'server-readable') {
    await discardUpload(input.attachmentId);
    return fail(403, E2EE_RECORDING_REFUSED);
  }

  const recordingKind = callRecordingKindOf(recording.kind);
  const mediaRefusal = recordingMediaRefusal(recordingKind, attachment.mimeType);
  if (mediaRefusal) return mediaRefusal;

  const bubble = await prisma.message.findFirst({
    where: { conversationId: call.conversationId, clientMessageId: callSummaryClientMessageId(input.callId) },
    select: BUBBLE_SELECT,
  });
  if (!bubble) return fail(409, 'CALL_BUBBLE_MISSING');
  if (bubble.deletedAt || !isWithinMessageLifetime(bubble, now)) {
    await discardUpload(input.attachmentId);
    return fail(404, 'CALL_BUBBLE_GONE');
  }
  const lifetime = await lifetimeWithRecording(prisma, call.conversationId, bubble, now);

  const claimed = await prisma.callRecording.updateMany({
    where: { AND: [{ id: recording.id }, UNLINKED_RECORDING] },
    data: { attachmentId: input.attachmentId, linkedAt: now },
  });
  if (claimed.count === 0) return fail(409, 'RECORDING_ALREADY_LINKED');

  const attached = await prisma.messageAttachment.updateMany({
    where: { AND: [{ id: input.attachmentId, uploadedBy: input.userId }, FREE_ATTACHMENT] },
    data: { messageId: bubble.id },
  });
  if (attached.count === 0) {
    await prisma.callRecording.updateMany({
      where: { id: recording.id, attachmentId: input.attachmentId },
      data: { attachmentId: null, linkedAt: null },
    });
    return fail(409, 'ATTACHMENT_ALREADY_ATTACHED');
  }

  await prisma.callRecording.updateMany({
    where: { AND: [{ id: recording.id }, OPEN_RECORDING] },
    data: { stoppedAt: now, stopReason: 'call-ended' },
  });

  if (lifetime) {
    await prisma.message.updateMany({
      where: { id: bubble.id, ...unsetOrNull('deletedAt'), AND: [messageLifetimeOpen(now)] },
      data: lifetime,
    });
  }

  const message = await prisma.message.findUniqueOrThrow({
    where: { id: bubble.id },
    include: CALL_SUMMARY_MESSAGE_INCLUDE,
  });

  return {
    kind: 'linked',
    message,
    conversationId: call.conversationId,
    consentedUserIds: recording.consentedUserIds.filter((id) => id !== input.userId),
    recordingKind,
    mediaKind: attachment.mimeType.startsWith('video/') ? 'video' : 'audio',
  };
}
