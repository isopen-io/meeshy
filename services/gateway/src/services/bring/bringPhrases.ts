/**
 * CE QU'UN BRING A DIT (#26042) : le message choisi en faisant sonner et la réponse choisie en arrêtant s'écrivent
 * dans la conversation privée des deux personnes, chacun signé de qui l'a dit, sous l'indicateur
 * `BringMessageMetadata`. La réponse part aussi, UNE fois, en notification à celui qui sonne.
 *
 * - Même chemin que la réaction d'appel (`../calls/callReactionMessage.ts`) : `postSystemNoticeWithOutcome`, ligne de
 *   membre, diffusion existante. Ce chemin ne notifie personne, n'appelle ni traducteur ni agent, et ne crédite rien
 *   au Jeu : la sonnerie et la notification de réponse suffisent, et les traductions naissent avec la ligne.
 * - Le tête-à-tête est celui qu'on ouvrirait en touchant la personne, le chiffré d'abord (`directPair.ts`) ; absent,
 *   il naît comme pour une amitié acceptée. Chiffré de bout en bout, ou fermé : RIEN ne s'y écrit, et rien ne
 *   s'écrit à côté, dans une conversation en clair.
 * - `unheard` (l'expéditeur est tenu dans le silence) : la ligne ne vit que pour lui, sans quoi l'absence de son
 *   message lui dirait que rien n'a sonné.
 * - Détaché de la sonnerie et de l'arrêt : chaque échec se journalise, et la notification part même si la
 *   conversation n'a pas pu être écrite.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { BringReplyNotificationMetadata } from '@meeshy/shared/types/notification';
import { bringMessageClientId, bringMessageMetadata, type BringMessageMark } from '@meeshy/shared/utils/bring-message';
import { bringMessagePhrase, bringReplyPhrase, writtenBringPhrase, type BringWrittenPhrase } from '@meeshy/shared/utils/bring-phrases';
import { notificationString } from '@meeshy/shared/utils/notification-strings';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import type { MessageTranslationJSON } from '../../utils/translation-transformer';
import type { BatteryNotifier } from '../battery/batteryPush';
import { postSystemNoticeWithOutcome, type NoticeRecipient, type SystemNoticeDeps } from '../conversations/conversationNotice';
import { directLookupWheres, firstFound, serverReadsMode, type DirectPair } from '../conversations/directPair';
import { RANK_SELECT, highestRankedConversation } from '../conversations/highestRanked';
import { isConversationClosed } from '../messaging/conversationWriteAdmission';
import type { BringSpokenPhrase } from './bringService';

/** Une réponse reste lisible deux heures, comme celle de « Tu vas bien ? ». */
const REPLY_TTL_MS = 2 * 60 * 60 * 1000;

export type WrittenBringMessage = {
  readonly messageId: string;
  readonly conversationId: string;
  readonly author: NoticeRecipient;
  readonly content: string;
  readonly language: string;
  readonly mark: BringMessageMark;
};

export type BringPhraseDeps = {
  readonly prisma: Pick<PrismaClient, 'user'> & SystemNoticeDeps['prisma'];
  readonly notice: Pick<SystemNoticeDeps, 'broadcast' | 'deliverTo'>;
  /** Fait naître le tête-à-tête d'une paire qui n'en a pas. */
  readonly createConversation: (pair: DirectPair) => Promise<{ readonly id: string }>;
  readonly notifications: BatteryNotifier | null;
  /** Ce qui suit une ligne écrite : compteurs de la conversation, curseur de lecture de qui a répondu. */
  readonly afterWrite: (written: WrittenBringMessage) => Promise<void>;
  readonly now: () => Date;
  readonly report: (message: string, error: unknown) => void;
};

type DirectConversation = { readonly id: string; readonly writable: boolean };

const authorOf = (spoken: BringSpokenPhrase): DirectPair =>
  spoken.direction === 'sent'
    ? { userId: spoken.fromUserId, peerId: spoken.toUserId }
    : { userId: spoken.toUserId, peerId: spoken.fromUserId };

const markOf = (spoken: BringSpokenPhrase): BringMessageMark =>
  spoken.direction === 'sent'
    ? { bringId: spoken.bringId, direction: 'sent', phrase: spoken.phrase }
    : { bringId: spoken.bringId, direction: 'reply', phrase: spoken.phrase };

const phraseWrittenBy = (language: string, mark: BringMessageMark): BringWrittenPhrase =>
  mark.direction === 'sent'
    ? writtenBringPhrase(language, (lang) => bringMessagePhrase(lang, mark.phrase))
    : writtenBringPhrase(language, (lang) => bringReplyPhrase(lang, mark.phrase));

const storedTranslations = (texts: Readonly<Record<string, string>>, createdAt: Date): Record<string, MessageTranslationJSON> =>
  Object.fromEntries(Object.entries(texts).map(([language, text]) => [language, { text, translationModel: 'premium', confidenceScore: 1, createdAt }]));

async function directConversationOf(deps: BringPhraseDeps, pair: DirectPair): Promise<DirectConversation | null> {
  const found = await firstFound(directLookupWheres(pair, { plaintext: false }), (where) =>
    highestRankedConversation((stream) => deps.prisma.conversation.findFirst({
      where: { ...where, ...stream.where },
      orderBy: stream.orderBy,
      select: { ...RANK_SELECT, encryptionMode: true, isActive: true, closedAt: true },
    })));
  return found && { id: found.id, writable: serverReadsMode(found.encryptionMode) && !isConversationClosed(found) };
}

/** Écrit la phrase, et rend la conversation des deux — celle que la notification ouvre, même si rien n'y est écrit. */
async function writeInConversation(deps: BringPhraseDeps, spoken: BringSpokenPhrase): Promise<string | null> {
  const pair = authorOf(spoken);
  const existing = await directConversationOf(deps, pair);
  if (existing && !existing.writable) return existing.id;
  if (!existing && spoken.unheard) return null;
  const conversationId = existing?.id ?? (await deps.createConversation(pair)).id;

  const [participant, user] = await Promise.all([
    deps.prisma.participant.findFirst({ where: { userId: pair.userId, conversationId, ...PARTICIPATION_VIVANTE }, select: { id: true, userId: true } }),
    deps.prisma.user.findUnique({ where: { id: pair.userId }, select: RECIPIENT_LANG_SELECT }),
  ]);
  if (!participant) return conversationId;

  const author: NoticeRecipient = { id: participant.id, userId: pair.userId };
  const mark = markOf(spoken);
  const phrase = phraseWrittenBy(recipientLanguage(user, 'fr'), mark);
  const outcome = await postSystemNoticeWithOutcome({ prisma: deps.prisma, ...deps.notice }, {
    conversationId,
    senderParticipantId: author.id,
    content: phrase.content,
    originalLanguage: phrase.language,
    translations: storedTranslations(phrase.translations, deps.now()),
    metadata: bringMessageMetadata(mark),
    clientMessageId: bringMessageClientId(mark),
    authoredBy: 'member',
    ...(spoken.unheard ? { onlyFor: { author, hiddenFromUserId: pair.peerId } } : {}),
  });
  if (outcome.kind === 'not-persisted') deps.report('Bring phrase not written:', new Error(`${spoken.bringId} ${spoken.direction}`));
  if (outcome.kind === 'written') {
    const messageId = (outcome.message as { readonly id: string }).id;
    await deps.afterWrite({ messageId, conversationId, author, content: phrase.content, language: phrase.language, mark });
  }
  return conversationId;
}

async function notifyReply(deps: BringPhraseDeps, spoken: Extract<BringSpokenPhrase, { readonly direction: 'reply' }>, conversationId: string | null): Promise<void> {
  if (deps.notifications === null) return;
  const [reader, person] = await Promise.all([
    deps.prisma.user.findUnique({ where: { id: spoken.fromUserId }, select: { id: true, ...RECIPIENT_LANG_SELECT } }),
    deps.prisma.user.findUnique({ where: { id: spoken.toUserId }, select: { id: true, username: true, displayName: true, avatar: true } }),
  ]);
  if (reader === null || person === null) return;
  const lang = recipientLanguage(reader, 'fr');
  const name = person.displayName?.trim() || person.username;
  const fine = spoken.phrase === 'ok';
  const metadata: BringReplyNotificationMetadata = {
    action: conversationId ? 'view_conversation' : 'view_profile',
    userId: person.id,
    kind: 'wellbeing',
    ...(fine ? { answer: 'fine' } : {}),
    via: 'bring',
    bringId: spoken.bringId,
    reply: spoken.phrase,
  };
  await deps.notifications.createNotification({
    userId: reader.id,
    type: 'wellbeing_answered',
    priority: 'normal',
    lang,
    title: `${name} ${notificationString(lang, fine ? 'check.fineAction' : 'bring.replyAction')}`,
    content: fine ? notificationString(lang, 'bring.replyOkBody') : bringReplyPhrase(lang, spoken.phrase),
    actor: { id: person.id, username: person.username, displayName: name, avatar: person.avatar },
    context: conversationId ? { conversationId } : {},
    metadata,
    collapseId: `wellbeing-answered-${person.id}`,
    expiresAt: new Date(deps.now().getTime() + REPLY_TTL_MS),
  });
}

/** Ne rejette jamais. La notification suit l'écriture, pour ouvrir la conversation où la réponse se lit. */
export async function recordBringPhrase(deps: BringPhraseDeps, spoken: BringSpokenPhrase): Promise<void> {
  const conversationId = await writeInConversation(deps, spoken).catch((error: unknown) => {
    deps.report('Bring phrase not written:', error);
    return null;
  });
  if (spoken.direction !== 'reply') return;
  await notifyReply(deps, spoken, conversationId).catch((error: unknown) => deps.report('Bring reply not notified:', error));
}
