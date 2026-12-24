/**
 * UN RÉGLAGE QU'ON AJUSTE TIENT SUR UNE LIGNE DU FIL (#26334).
 *
 * Essayer trois durées de suite n'écrit pas trois lignes « Awa a réglé la durée
 * de vie… » : tant que rien d'autre n'a paru dans le fil, la ligne que la même
 * personne vient d'écrire CHANGE. Elle garde sa place et son heure, et les
 * clients la relisent par `message:edited` avec `isEdited: false`, la convention
 * de la ligne d'arrivées (`globalArrivalsNotice.ts`) : personne n'a modifié ce
 * message, le serveur l'a complété. Revenue à la valeur d'avant, elle le dit ;
 * elle ne disparaît pas.
 *
 * Deux étages, parce que tous les avis ne se regroupent pas selon la même règle :
 * {@link postRepeatableNotice} est celle d'un réglage de conversation ;
 * {@link rewriteSystemNotice} réécrit la ligne qu'on lui désigne, pour qui a la
 * sienne (les traces d'épiage, #26335).
 */
import type { Prisma } from '@meeshy/shared/prisma/client';
import type { Message } from '@meeshy/shared/types/index';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { parseConversationNotice, type ConversationNotice, type MemberRemovedNotice } from '@meeshy/shared/utils/conversation-notice';
import { messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import { systemEventFromMessage } from '../../routes/conversations/utils/last-message-nature';
import { broadcastMessageMutation, type MessageMutationManager } from '../../socketio/broadcastMessageMutation';
import type { PreviewPrisma } from '../../socketio/emitConversationPreviewUpdate';
import { participantUserRoomTargets } from '../../socketio/emitToConversationParticipants';
import { BORN_MASKED_SELECT, isBornMasked } from '../../socketio/maskedReaders';
import { buildMessageEditedCore, rewrittenLineLifetime } from '../../socketio/messageEditedPayload';
import { KeyedMutex } from '../../utils/keyed-mutex';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { withoutCaptureNotices } from '../messaging/captureNoticeVisibility';
import { authorReadsDeadline } from '../messaging/lifetimeDeadlineView';
import { lifetimeAtRewrite, type AwaitingLifetimeRow } from '../messaging/messageLifetime';
import {
  noticeAudience,
  noticeDelivery,
  noticeFallbackContent,
  noticePayload,
  postConversationNotice,
  type SocketNoticeGateway,
  type SystemNoticeDeps,
} from './conversationNotice';

const logger = enhancedLogger.child({ module: 'RepeatedNotice' });

type NoticeManager = NonNullable<ReturnType<NonNullable<SocketNoticeGateway>['getManager']>> & MessageMutationManager & {
  startRewrittenLineLifetime?(line: AwaitingLifetimeRow, conversationId: string): Promise<void>;
};

export type RepeatedNoticeDeps = {
  readonly prisma: SystemNoticeDeps['prisma'] & PreviewPrisma;
  /** Absente, la ligne reste persistée : personne n'est prévenu en direct. */
  readonly gateway: { getManager(): NoticeManager | null | undefined } | null | undefined;
};

/** Un avis qui dit un ÉTAT, que le suivant remplace. Retirer Bob puis Chloé sont deux faits, donc deux lignes. */
export type RepeatableNotice = Exclude<ConversationNotice, MemberRemovedNotice>;

export type RepeatableNoticeInput = {
  readonly conversationId: string;
  readonly notice: RepeatableNotice;
  /** `User.id` de l'acteur ; `notice.actor` le nomme par son `Participant.id`. */
  readonly actorUserId: string;
};

export type RewrittenNoticeInput = {
  readonly conversationId: string;
  readonly messageId: string;
  /** `Participant.id` de l'auteur de la ligne : on ne réécrit que la sienne. */
  readonly senderParticipantId: string;
  readonly actorUserId: string;
  /** Repli FRANÇAIS pour les surfaces sans rendu dédié ; la vérité est dans `metadata`. */
  readonly content: string;
  readonly metadata: Readonly<Record<string, unknown>>;
};

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Deux réglages simultanés liraient la même ligne, ou son absence, et en écriraient deux. Entre instances, c'est le pire qui arrive. */
const conversationQueue = new KeyedMutex();

/**
 * Annonce un réglage : met à jour la dernière ligne du fil quand la même
 * personne y a dit la même chose, sinon en écrit une, par
 * {@link postConversationNotice}. **Ne rejette jamais** : l'avis est un
 * accessoire du geste, et toute panne retombe sur la ligne neuve.
 */
export function postRepeatableNotice(deps: RepeatedNoticeDeps, input: RepeatableNoticeInput): Promise<unknown | null> {
  const { conversationId, notice, actorUserId } = input;
  return conversationQueue.runExclusive(conversationId, async () => {
    const messageId = await repeatedLine(deps, input);
    const rewritten = messageId === null
      ? null
      : await rewriteSystemNotice(deps, {
          conversationId,
          messageId,
          senderParticipantId: notice.actor.participantId,
          actorUserId,
          content: noticeFallbackContent(notice),
          metadata: notice,
        });
    return rewritten ?? postConversationNotice({ prisma: deps.prisma, ...noticeDelivery(deps.gateway) }, { conversationId, notice });
  });
}

/** Lignes nées masquées que la recherche peut enjamber avant d'atteindre la dernière ligne lue de tous. */
const NEWEST_LINES_READ = 8;

/**
 * La dernière ligne du fil, quand c'est celle que ce geste répète. Un avis de
 * capture et une ligne née masquée ne sont pas dans le fil de tous : comptés, ils
 * feraient naître une seconde ligne qui trahirait leur présence.
 */
async function repeatedLine(deps: RepeatedNoticeDeps, { conversationId, notice }: RepeatableNoticeInput): Promise<string | null> {
  try {
    const newest = await deps.prisma.message.findMany({
      where: withoutCaptureNotices({ conversationId, deletedAt: null, AND: [messageLifetimeOpen()] }),
      orderBy: { createdAt: 'desc' },
      take: NEWEST_LINES_READ,
      select: { id: true, senderId: true, metadata: true, ...BORN_MASKED_SELECT },
    });
    const last = newest.find((line) => !isBornMasked(line));
    const repeats = last?.senderId === notice.actor.participantId && parseConversationNotice(last.metadata)?.kind === notice.kind;
    return repeats ? last.id : null;
  } catch (error) {
    logger.warn('repeated notice lookup failed — writing a new line', { conversationId, kind: notice.kind, error: reasonOf(error) });
    return null;
  }
}

const LINE_AUTHOR = {
  sender: {
    select: {
      id: true,
      userId: true,
      type: true,
      displayName: true,
      nickname: true,
      avatar: true,
      user: { select: { id: true, username: true, displayName: true, firstName: true, lastName: true, avatar: true } },
    },
  },
} as const satisfies Prisma.MessageInclude;

/**
 * Réécrit une ligne système que `senderParticipantId` a signée, et l'annonce.
 * `null` quand elle n'est plus dans le fil (supprimée, échue) ou que l'écriture
 * échoue : à l'appelant d'en écrire une. La ligne suit le réglage de durée de vie
 * DU MOMENT, comme la ligne neuve qu'elle évite.
 */
export async function rewriteSystemNotice(deps: RepeatedNoticeDeps, input: RewrittenNoticeInput): Promise<unknown | null> {
  const { conversationId, messageId, senderParticipantId, content, metadata } = input;
  const at = new Date();
  try {
    const lifetime = await lifetimeAtRewrite(deps.prisma, { conversationId, senderId: senderParticipantId, now: at });
    const line = await deps.prisma.message.update({
      where: {
        id: messageId, conversationId, senderId: senderParticipantId, messageSource: 'system',
        deletedAt: null, AND: [messageLifetimeOpen(at)],
      },
      data: { content, metadata: metadata as Prisma.InputJsonObject, ...lifetime },
      include: LINE_AUTHOR,
    });
    await announceRewrite(deps, input, line as unknown as Message, at);
    return line;
  } catch (error) {
    logger.warn('system notice not rewritten', { conversationId, messageId, kind: metadata.kind, error: reasonOf(error) });
    return null;
  }
}

async function announceRewrite(deps: RepeatedNoticeDeps, input: RewrittenNoticeInput, line: Message, at: Date): Promise<void> {
  const { conversationId, messageId, actorUserId } = input;
  const notAnnounced = (error: unknown): void => logger.warn('system notice rewritten but not broadcast', { conversationId, messageId, error: reasonOf(error) });
  try {
    const manager = deps.gateway?.getManager();
    if (!manager) return;
    const audience = await noticeAudience(deps.prisma, conversationId);
    const payload = rewrittenPayload(line, conversationId, at, await authorReadsDeadline(deps.prisma, line, at));
    if (audience.kind === 'room') {
      await broadcastMessageMutation({
        eventType: 'edited', atRest: false, manager, prisma: deps.prisma, conversationId, actorUserId, messageId, payload, onError: notAnnounced,
      });
      await manager.startRewrittenLineLifetime?.(line, conversationId);
      return;
    }
    const io = manager.getIO();
    for (const { room } of participantUserRoomTargets(audience.recipients)) io?.to(room).emit(SERVER_EVENTS.MESSAGE_EDITED, payload);
  } catch (error) {
    notAnnounced(error);
  }
}

/** La ligne ENTIÈRE sous sa nouvelle forme : un client qui remplace la sienne par la trame n'y perd rien. */
function rewrittenPayload(line: Message, conversationId: string, at: Date, readsDeadline: boolean) {
  const systemEvent = systemEventFromMessage({ messageType: line.messageType, messageSource: 'system', metadata: line.metadata });
  return {
    ...noticePayload(line, conversationId, readsDeadline),
    ...buildMessageEditedCore(line, { conversationId, content: line.content, isEdited: false, editedAt: at }),
    ...rewrittenLineLifetime(line, readsDeadline),
    ...(systemEvent ? { systemEvent } : {}),
  };
}
