import type { AudioTranslationFailedEventData, TranscriptionFailedEventData } from '@meeshy/shared/types/socketio-events';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

import { servedAttachmentTranslations } from '../services/attachments/servedAttachmentTranslations';
import { openedPieceReaders } from '../services/attachments/protectedPieceOpening';
import type { ConversationRoomEmitter } from './emitToConversationParticipants';
import { flooredMessageContext, flooredTarget, pieceTextAudience } from './flooredAudience';
import { PLAN_UNAVAILABLE } from './planOutcome';
import { readerSignedPlanForMessageIdBestEffort } from './readerSignedDelivery';
import { safeBroadcast } from './serverEmit';
import { serializeAttachmentForSocket, type SocketAttachmentRow } from './serializeAttachmentForSocket';

type Audience = Parameters<typeof pieceTextAudience>[0];
/** La cible d'une émission : une room, ou l'union de plusieurs. */
type PieceEmitter = { to(rooms: string | string[]): ReturnType<ConversationRoomEmitter['to']> };
type OnError = (error: unknown) => void;

type ProcessingFailure = {
  readonly taskId?: string;
  readonly messageId: string;
  readonly attachmentId: string;
  readonly error: string;
  readonly errorCode?: string;
};

/**
 * L'échec d'une transcription ou d'une traduction audio a l'audience de sa
 * réussite (#21818) : pour une pièce protégée, l'annoncer à la conversation
 * dirait qu'un lecteur l'a ouverte et en a demandé le texte.
 */
export async function emitPieceProcessingFailed(input: {
  readonly io: PieceEmitter;
  readonly prisma: Audience;
  readonly event: typeof SERVER_EVENTS.TRANSCRIPTION_FAILED | typeof SERVER_EVENTS.AUDIO_TRANSLATION_FAILED;
  readonly failure: ProcessingFailure;
  readonly onError: OnError;
}): Promise<void> {
  const { io, prisma, event, failure, onError } = input;
  try {
    const { conversationId, protection } = await flooredMessageContext(prisma, failure, onError);
    if (!conversationId) return;
    const audience = await pieceTextAudience(prisma, conversationId, failure, onError, { protection });
    const payload: TranscriptionFailedEventData & AudioTranslationFailedEventData = {
      messageId: failure.messageId,
      attachmentId: failure.attachmentId,
      conversationId,
      error: failure.error,
      errorCode: failure.errorCode,
      taskId: failure.taskId,
    };
    flooredTarget((rooms) => io.to(rooms), audience)?.emit(event, payload);
  } catch (error) {
    onError(error);
  }
}

/**
 * La pièce enrichie d'un message protégé, pour les seuls lecteurs qui l'ont
 * ouverte (#21818). `message:attachment-updated` est le seul canal d'une
 * traduction sans piste (#16340), et le seul que le web écoute pour une
 * traduction : le taire laisserait la demande sans réponse. Les adresses sont
 * signées par lecteur, comme pour toute pièce protégée (#9646).
 */
export async function emitOpenedPieceUpdated(input: {
  readonly io: PieceEmitter;
  readonly prisma: Audience & Parameters<typeof readerSignedPlanForMessageIdBestEffort>[0];
  readonly conversationId: string;
  readonly messageId: string;
  readonly attachment: SocketAttachmentRow & { readonly id: string; readonly transcription?: unknown; readonly translations?: unknown };
  readonly onError: OnError;
}): Promise<void> {
  const { io, prisma, conversationId, messageId, attachment: row, onError } = input;
  const { protection } = await flooredMessageContext(prisma, { messageId, attachmentId: row.id }, onError);
  const audience = await pieceTextAudience(prisma, conversationId, { messageId, attachmentId: row.id }, onError, { protection });
  if (audience.kind === 'unknown') return;
  const excluded = new Set(audience.exceptRooms);
  const attachment = {
    ...serializeAttachmentForSocket(row),
    transcription: row.transcription ?? null,
    translations: servedAttachmentTranslations(row.translations ?? null),
  };
  const plan = await readerSignedPlanForMessageIdBestEffort(prisma, { conversationId, messageId, attachments: [attachment] }, onError);
  if (plan === PLAN_UNAVAILABLE) return;
  for (const reader of await openedPieceReaders(prisma, row.id)) {
    const room = ROOMS.user(reader.userId ?? reader.id);
    if (excluded.has(room)) continue;
    safeBroadcast(`attachment-updated (opened piece ${room})`, () =>
      io.to(room).emit(SERVER_EVENTS.MESSAGE_ATTACHMENT_UPDATED, {
        conversationId,
        messageId,
        attachmentId: row.id,
        attachment: plan ? plan.signAttachment(attachment, reader.id) : attachment,
      }));
  }
}
