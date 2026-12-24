import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Message } from '@meeshy/shared/types/index';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { ConversationNotice, NoticeActor } from '@meeshy/shared/utils/conversation-notice';
import { formatMessageLifetime } from '@meeshy/shared/utils/conversation-preview-strings';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { participantUserRoomTargets } from '../../socketio/emitToConversationParticipants';
import { buildMessageNewPayload } from '../../socketio/messageNewPayload';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { stripClientMessageId } from '../../socketio/utils/message-ack-shaping';
import { BORN_MASKED_AT, MASKED_READERS_SELECT } from '../../socketio/maskedReaders';
import { authorReadsDeadline } from '../messaging/lifetimeDeadlineView';
import { LIVE_MESSAGE_MARK, lifetimeAtSend } from '../messaging/liveMessage';
import { servedClearAtRest } from '../messaging/serverAtRest';
import type { ReaderTraceDb } from '../traces/traceSharing';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { transformTranslationsToArray, type MessageTranslationJSON } from '../../utils/translation-transformer';
import type { SealedNotice } from './noticeAtRest';
import { advanceOwnClock } from './ownClock';
import { sealMessageIfConversationObsoleted } from './obsoleteMessageSeal';

const logger = enhancedLogger.child({ module: 'ConversationNotice' });

/** Un destinataire nommé d'un avis : sa room personnelle est `userId ?? id`. */
export type NoticeRecipient = { readonly id: string; readonly userId: string | null };

export type SystemNoticeDeps = {
  /**
   * `conversation` pour avancer l'horloge du fil : l'avis DEVIENT son dernier message (#5914).
   * `participant` pour nommer le créateur d'un groupe encore silencieux (#14659).
   */
  readonly prisma: Pick<PrismaClient, 'message' | 'conversation' | 'participant' | 'ownConversationClock'> & ReaderTraceDb;
  /** `MeeshySocketIOManager.broadcastMessage` (`message:new` + `conversation:updated`). Absent = l'avis reste persisté. */
  readonly broadcast?: (message: unknown, conversationId: string) => Promise<void>;
  /**
   * #14659 — la remise d'un avis d'une conversation encore SILENCIEUSE : à ses
   * seuls destinataires nommés, sur leur room personnelle, jamais à la room.
   * Absent = rien en direct dans une conversation silencieuse (fail-closed).
   * `readsDeadline` : l'échéance de la ligne peut-elle y être dite (#26334) ?
   */
  readonly deliverTo?: (message: unknown, conversationId: string, recipients: readonly NoticeRecipient[], readsDeadline: boolean) => Promise<void>;
};

export type SystemNoticeInput = {
  readonly conversationId: string;
  /** `Participant.id` de celui qui a fait le geste — l'auteur de l'avis. */
  readonly senderParticipantId: string;
  /** Repli FRANÇAIS pour les surfaces sans rendu dédié ; la vérité est dans `metadata`. */
  readonly content: string;
  /** La langue de `content` quand le repli n'est pas français (l'avis de chiffrement garde son texte historique, #11416). */
  readonly originalLanguage?: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  /** Un avis qui meurt : détruit par le balayage des éphémères (avis de capture, #9629). Absent : l'avis vit. */
  readonly expiresAt?: Date;
  /**
   * `false` : l'avis est une ligne SILENCIEUSE — il ne devient pas le dernier
   * message du fil, donc ne fait remonter la conversation chez personne (#9630).
   */
  readonly advanceConversationClock?: boolean;
  /**
   * `member` : la ligne est un message SIMPLE de son auteur (`text`, source
   * `user`), pas un avis — la réaction d'appel (#24124). Absent : un avis système.
   */
  readonly authoredBy?: 'system' | 'member';
  /** Clé d'unicité dans la conversation (#26042) : une seconde écriture rend `already-written`, sans rien diffuser. */
  readonly clientMessageId?: string;
  /** Les traductions déjà connues de `content` : la ligne naît traduite, aucun traducteur n'est appelé. */
  readonly translations?: Readonly<Record<string, MessageTranslationJSON>>;
  /**
   * La ligne n'existe que pour son auteur (#26042) : elle naît masquée à cette personne, comme un « supprimer pour moi »
   * qu'elle aurait fait, et part par la diffusion ORDINAIRE, dont l'audience exclut qui l'a masquée. Elle n'écrit rien
   * sur `Conversation` : elle avance l'horloge de son seul auteur (`ownClock.ts`).
   */
  readonly hiddenFrom?: { readonly userId: string; readonly authorUserId: string };
  /** La ligne telle qu'elle se range au repos (`noticeAtRest.ts`) ; `content` et `translations` restent ce qui part. */
  readonly sealed?: SealedNotice;
  /** Relu APRÈS l'écriture, avant toute diffusion : faux, la ligne est retirée et rien ne part. */
  readonly stillAdmitted?: () => Promise<boolean>;
};

export type SocketNoticeGateway = {
  getManager(): {
    broadcastMessage?: (message: never, conversationId: string) => Promise<void>;
    getIO?: () => ServerEmitIO;
  } | null | undefined;
} | null | undefined;

/**
 * L'acteur d'un avis, lu sur sa ligne `Participant` : le nom AFFICHÉ dans la
 * conversation, celui que l'avis d'arrivée pose déjà pour l'arrivant.
 */
export function noticeActor(participant: { readonly id: string; readonly displayName: string }): NoticeActor {
  return { participantId: participant.id, displayName: participant.displayName };
}

/** La diffusion d'un avis par la passerelle Socket.IO de l'instance, quand elle existe. */
export function noticeBroadcast(gateway: SocketNoticeGateway): SystemNoticeDeps['broadcast'] {
  return async (message, conversationId) => {
    await gateway?.getManager()?.broadcastMessage?.(message as never, conversationId);
  };
}

/** La ligne d'un avis telle qu'elle part, ENTIÈRE — à sa naissance comme à sa réécriture (`repeatedNotice.ts`). */
export function noticePayload(notice: Message, conversationId: string, readsDeadline: boolean) {
  const translations = transformTranslationsToArray(notice.id, (notice as { translations?: unknown }).translations as Record<string, MessageTranslationJSON> | null);
  return stripClientMessageId({
    ...buildMessageNewPayload(notice, { conversationId, translations, attachments: [], replyTo: undefined, readsDeadline }),
    originalContent: notice.content,
    metadata: notice.metadata || undefined,
  });
}

/**
 * #14659 — la diffusion d'un avis ET sa remise ciblée, par la passerelle de
 * l'instance. La remise ciblée ne porte que `message:new` : ni
 * `conversation:updated`, ni non-lu, ni file hors ligne — une conversation que
 * la liste tait n'a pas de ligne à faire remonter, et son créateur relit le fil
 * à l'ouverture.
 */
export function noticeDelivery(gateway: SocketNoticeGateway): Pick<SystemNoticeDeps, 'broadcast' | 'deliverTo'> {
  return {
    broadcast: noticeBroadcast(gateway),
    deliverTo: async (message, conversationId, recipients, readsDeadline) => {
      const io = gateway?.getManager()?.getIO?.();
      if (!io) return;
      const payload = noticePayload(message as Message, conversationId, readsDeadline);
      for (const { room } of participantUserRoomTargets(recipients)) {
        io.to(room).emit(SERVER_EVENTS.MESSAGE_NEW, payload);
      }
    },
  };
}

function messageCreatedAt(message: unknown): Date {
  if (typeof message === 'object' && message !== null && 'createdAt' in message) {
    const brut = (message as { createdAt: unknown }).createdAt;
    if (brut instanceof Date) return brut;
    if (typeof brut === 'string' || typeof brut === 'number') {
      const d = new Date(brut);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return new Date();
}

/**
 * Écrit un message système, avance l'horloge du fil sur SON `createdAt`, puis
 * le diffuse — le chemin d'un message ordinaire, que `message.create()` en
 * direct court-circuite (`messagePostSaveEffects`).
 *
 * **Ne rejette jamais.** L'avis est un accessoire du geste, pas sa condition :
 * chaque étape est gardée séparément, et une panne se solde par un `null` ou
 * une ligne de log, jamais par un geste refusé.
 */
/**
 * **CE QUE « RIEN N'EST SERVI » VEUT DIRE — DEUX CAS, PAS UN** (#23406).
 *
 * `postSystemNotice` rendait `null` pour deux situations que son appelant ne
 * pouvait pas distinguer, et qui ne s'arbitrent pas pareil :
 *
 * | issue | ce qui s'est passé |
 * |---|---|
 * | `written` | la ligne existe et part |
 * | `not-persisted` | `message.create` a LEVÉ — **rien n'a été écrit** |
 * | `sealed` | la ligne A ÉTÉ écrite, puis scellée parce que la conversation est obsolète (#14643) |
 *
 * Le troisième n'est pas une panne : c'est une décision produit appliquée à un
 * avis parfaitement écrit. Un appelant qui rend un jeton de débit « parce que
 * rien n'a été écrit » rendrait donc aussi celui d'un geste qui a écrit, et
 * ouvrirait une lecture gratuite à qui peut atteindre cet état — c'est le
 * constat de #23406, et la raison de ce type SOMME plutôt que d'un `null`
 * partagé. **L'unité qui SAIT déclare ; l'appelant décide.**
 */
export type SystemNoticeOutcome =
  | { readonly kind: 'written'; readonly message: unknown }
  | { readonly kind: 'not-persisted' }
  /** Sa `clientMessageId` est déjà prise dans la conversation : rien n'est écrit ni diffusé. */
  | { readonly kind: 'already-written' }
  /** Écrite, puis retirée : la conversation a changé de régime entre-temps (`stillAdmitted`). */
  | { readonly kind: 'withdrawn' }
  | { readonly kind: 'sealed' };

/**
 * La projection historique : le message, ou `null` pour l'une ou l'autre des
 * deux façons de ne rien servir. Ses appelants ne demandent rien de plus — un
 * lot qui a besoin de la DISTINCTION appelle `postSystemNoticeWithOutcome`,
 * sans réécrire les autres.
 */
export async function postSystemNotice(deps: SystemNoticeDeps, input: SystemNoticeInput): Promise<unknown | null> {
  const outcome = await postSystemNoticeWithOutcome(deps, input);
  return outcome.kind === 'written' ? outcome.message : null;
}

const SYSTEM_LINE = { messageType: 'system', messageSource: 'system' } as const;
const MEMBER_LINE = { messageType: 'text', messageSource: 'user' } as const;

export async function postSystemNoticeWithOutcome(deps: SystemNoticeDeps, input: SystemNoticeInput): Promise<SystemNoticeOutcome> {
  let message: unknown;
  try {
    message = await deps.prisma.message.create({
      data: {
        conversationId: input.conversationId,
        senderId: input.senderParticipantId,
        content: input.sealed ? '' : input.content,
        originalLanguage: input.originalLanguage ?? 'fr',
        ...(input.authoredBy === 'member' ? MEMBER_LINE : SYSTEM_LINE),
        metadata: input.metadata,
        ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
        ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
        ...(input.translations ? { translations: input.translations } : {}),
        ...(input.sealed ? { isEncrypted: true, ...input.sealed } : {}),
        ...(input.hiddenFrom ? { userDeletions: { create: { userId: input.hiddenFrom.userId, deletedAt: BORN_MASKED_AT } } } : {}),
        ...LIVE_MESSAGE_MARK, ...(await lifetimeAtSend(deps.prisma, { conversationId: input.conversationId, senderId: input.senderParticipantId })),
      },
      ...(input.hiddenFrom ? { include: { userDeletions: MASKED_READERS_SELECT.userDeletions } } : {}),
    } as never);
  } catch (error) {
    if (input.clientMessageId && isUniqueConflict(error)) return { kind: 'already-written' };
    logger.warn('system notice not written', {
      conversationId: input.conversationId,
      kind: input.metadata.kind,
      error: error instanceof Error ? error.message : String(error),
    });
    return { kind: 'not-persisted' };
  }

  if (input.stillAdmitted && !(await stillAdmitted(input.stillAdmitted))) {
    await withdraw(deps, message, input.conversationId);
    return { kind: 'withdrawn' };
  }
  if (await sealedByObsolescence(deps, message, input.conversationId)) return { kind: 'sealed' };
  if (input.sealed) message = servedClearAtRest(message as Message, input.content, input.translations ?? null);

  const masked = input.hiddenFrom !== undefined;
  if (input.advanceConversationClock === false) return servedOutcome(await deliver(deps, message, input.conversationId, masked));
  if (input.hiddenFrom) {
    await advanceOwnClock(deps.prisma, { userId: input.hiddenFrom.authorUserId, conversationId: input.conversationId, lineAt: messageCreatedAt(message) });
    return servedOutcome(await deliver(deps, message, input.conversationId, masked));
  }
  if (input.authoredBy === 'member') await startConversation(deps, input.conversationId);

  try {
    await deps.prisma.conversation.update({
      where: { id: input.conversationId },
      data: { lastMessageAt: messageCreatedAt(message) },
    } as never);
  } catch (error) {
    logger.warn('system notice written but conversation clock not advanced', {
      conversationId: input.conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return servedOutcome(await deliver(deps, message, input.conversationId, masked));
}

const isUniqueConflict = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';

const stillAdmitted = (read: () => Promise<boolean>): Promise<boolean> => read().catch(() => false);

async function withdraw(deps: SystemNoticeDeps, message: unknown, conversationId: string): Promise<void> {
  const id = messageId(message);
  try {
    if (id !== null) await deps.prisma.message.deleteMany({ where: { id } });
  } catch (error) {
    logger.error('member line written under a stale regime and not withdrawn', { conversationId, messageId: id, error });
  }
}

/** Un message de membre qui avance l'horloge OUVRE le fil resté silencieux, comme un message envoyé ; l'autre le voit. */
async function startConversation(deps: SystemNoticeDeps, conversationId: string): Promise<void> {
  try {
    await deps.prisma.conversation.updateMany({ where: { id: conversationId, firstMessageSentAt: null }, data: { firstMessageSentAt: new Date() } });
  } catch (error) {
    logger.warn('member line written but conversation not started', {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * `deliver` rend le message, ou `null` quand la DIFFUSION n'a pas abouti — et
 * ce `null`-là n'est ni l'un ni l'autre des deux cas ci-dessus : la ligne
 * existe. Elle est donc classée `sealed` plutôt que `not-persisted`, parce que
 * le seul arbitrage qui dépend de la distinction est « rien n'a été écrit », et
 * qu'il serait FAUX ici. (Mesuré : `deliver` ne rend `null` qu'avec une ligne
 * dont l'identifiant est illisible — un cas qui n'arrive pas sur un `create`
 * réussi, et dont la lecture sûre est « ne rien rendre ».)
 */
const servedOutcome = (message: unknown): SystemNoticeOutcome =>
  message === null || message === undefined ? { kind: 'sealed' } : { kind: 'written', message };

function messageId(message: unknown): string | null {
  if (typeof message !== 'object' || message === null || !('id' in message)) return null;
  const id = (message as { id: unknown }).id;
  return typeof id === 'string' ? id : null;
}

/** #14643 — un avis écrit pendant l'obsolescence de sa conversation naît effacé et ne part pas. */
async function sealedByObsolescence(deps: SystemNoticeDeps, message: unknown, conversationId: string): Promise<boolean> {
  const id = messageId(message);
  return id !== null && sealMessageIfConversationObsoleted(deps.prisma, { conversationId, messageId: id });
}

/** Un groupe a UN créateur ; la borne tient une donnée anormale sans lire l'effectif (#20020). */
const CREATOR_READ_BOUND = 8;

export type NoticeAudience = { readonly kind: 'room' } | { readonly kind: 'named'; readonly recipients: readonly NoticeRecipient[] };

/**
 * #14659 — ce que la liste montre (`emptyDirectVisibility`) : une conversation
 * `direct`/`group` dont `firstMessageSentAt` est posé-et-nul n'est visible que
 * de son créateur ; sans créateur, de tous. `count` ne matche jamais un
 * document où le champ est ABSENT (groupe d'avant #14644) : il reste diffusé.
 */
export async function noticeAudience(prisma: Pick<PrismaClient, 'conversation' | 'participant'>, conversationId: string): Promise<NoticeAudience> {
  const silent = await prisma.conversation.count({
    where: { id: conversationId, type: { in: ['direct', 'group'] }, firstMessageSentAt: null },
  });
  if (!(silent > 0)) return { kind: 'room' };
  const creators = await prisma.participant.findMany({
    where: { conversationId, role: 'creator', ...PARTICIPATION_VIVANTE },
    select: { id: true, userId: true },
    take: CREATOR_READ_BOUND,
  });
  return creators.length === 0 ? { kind: 'room' } : { kind: 'named', recipients: creators };
}

async function deliver(deps: SystemNoticeDeps, message: unknown, conversationId: string, masked: boolean): Promise<unknown> {
  if (!deps.broadcast && !deps.deliverTo) return message;
  let audience: NoticeAudience;
  try {
    audience = masked ? { kind: 'room' } : await noticeAudience(deps.prisma, conversationId);
  } catch (error) {
    logger.warn('system notice written but audience unknown — not broadcast', {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return message;
  }
  try {
    if (audience.kind === 'room') await deps.broadcast?.(message, conversationId);
    else if (deps.deliverTo) await deps.deliverTo(message, conversationId, audience.recipients, await authorReadsDeadline(deps.prisma, message as Message));
  } catch (error) {
    logger.warn('system notice written but not broadcast', {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return message;
}

/** Le repli FRANÇAIS d'un avis de vie du groupe, pour les surfaces sans rendu dédié ; la vérité est dans `metadata`. */
export function noticeFallbackContent(notice: ConversationNotice): string {
  switch (notice.kind) {
    case 'member-removed':
      return `${notice.actor.displayName} a retiré ${notice.target.displayName}`;
    case 'member-left':
      return `${notice.actor.displayName} a quitté la conversation`;
    case 'conversation-renamed':
      return `${notice.actor.displayName} a modifié le nom du groupe`;
    case 'conversation-image':
      return `${notice.actor.displayName} a modifié la photo du groupe`;
    case 'message-lifetime':
      return notice.seconds === null
        ? `${notice.actor.displayName} a désactivé la durée de vie des messages`
        : `${notice.actor.displayName} a réglé la durée de vie sur ${formatMessageLifetime('fr', notice.seconds)}`;
    case 'conversation-background':
      return notice.change === 'reset'
        ? `${notice.actor.displayName} a rétabli le fond d’origine`
        : `${notice.actor.displayName} a changé le fond`;
  }
}

/**
 * Annonce un geste de vie du groupe (#7593) — retrait par un tiers, départ
 * volontaire, renommage, changement d'image. La ligne de liste en lit la clé
 * localisable et l'acteur (`systemEventFromMessage`).
 */
export async function postConversationNotice(
  deps: SystemNoticeDeps,
  input: { readonly conversationId: string; readonly notice: ConversationNotice },
): Promise<unknown | null> {
  return postSystemNotice(deps, {
    conversationId: input.conversationId,
    senderParticipantId: input.notice.actor.participantId,
    content: noticeFallbackContent(input.notice),
    metadata: input.notice,
  });
}
