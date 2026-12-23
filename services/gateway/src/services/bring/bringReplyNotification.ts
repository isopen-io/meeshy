/**
 * « MINA RÉPOND À TON BRING » : la notification d'une réponse (#26042, #26050), à celui qui a fait sonner. `reply` y
 * est quand le serveur connaît la réponse prête ; sinon — conversation chiffrée de bout en bout — elle dit seulement
 * qu'une réponse existe, et ouvre la conversation.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { BringStopReply } from '@meeshy/shared/types/bring';
import type { BringReplyNotificationMetadata } from '@meeshy/shared/types/notification';
import { bringReplyPhrase } from '@meeshy/shared/utils/bring-phrases';
import { notificationString } from '@meeshy/shared/utils/notification-strings';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import type { BatteryNotifier } from '../battery/batteryPush';

/** Une réponse reste lisible deux heures, comme celle de « Tu vas bien ? ». */
const REPLY_TTL_MS = 2 * 60 * 60 * 1000;

export type BringReplyNotifyDeps = {
  readonly prisma: Pick<PrismaClient, 'user'>;
  /** `notification.showPreview` du lecteur : faux ⇒ le titre ne dit pas la réponse. */
  readonly showsPreview: (userId: string) => Promise<boolean>;
  readonly notifications: BatteryNotifier | null;
  readonly now: () => Date;
};

export type BringReplyNews = { readonly bringId: string; readonly fromUserId: string; readonly toUserId: string; readonly phrase?: BringStopReply };

/** Le corps générique des aperçus masqués quand le serveur ne connaît pas la réponse : le titre dit tout ce qu'il sait. */
const replyBody = (lang: string, phrase: BringStopReply | undefined, showsPreview: boolean): string => {
  if (phrase === undefined) return notificationString(lang, 'push.private');
  return phrase === 'ok' && showsPreview ? notificationString(lang, 'bring.replyOkBody') : bringReplyPhrase(lang, phrase);
};

export async function notifyBringReply(deps: BringReplyNotifyDeps, news: BringReplyNews, conversationId: string | null): Promise<void> {
  if (deps.notifications === null) return;
  const [reader, person, showsPreview] = await Promise.all([
    deps.prisma.user.findUnique({ where: { id: news.fromUserId }, select: { id: true, ...RECIPIENT_LANG_SELECT } }),
    deps.prisma.user.findUnique({ where: { id: news.toUserId }, select: { id: true, username: true, displayName: true, avatar: true } }),
    deps.showsPreview(news.fromUserId),
  ]);
  if (reader === null || person === null) return;
  const lang = recipientLanguage(reader, 'fr');
  const name = person.displayName?.trim() || person.username;
  const fine = news.phrase === 'ok';
  const metadata: BringReplyNotificationMetadata = {
    action: conversationId ? 'view_conversation' : 'view_profile',
    userId: person.id,
    kind: 'wellbeing',
    ...(fine ? { answer: 'fine' } : {}),
    via: 'bring',
    bringId: news.bringId,
    ...(news.phrase ? { reply: news.phrase } : {}),
  };
  await deps.notifications.createNotification({
    userId: reader.id,
    type: 'wellbeing_answered',
    priority: 'normal',
    lang,
    title: `${name} ${notificationString(lang, fine && showsPreview ? 'check.fineAction' : 'bring.replyAction')}`,
    content: replyBody(lang, news.phrase, showsPreview),
    actor: { id: person.id, username: person.username, displayName: name, avatar: person.avatar },
    context: conversationId ? { conversationId } : {},
    metadata,
    collapseId: `wellbeing-answered-${person.id}`,
    expiresAt: new Date(deps.now().getTime() + REPLY_TTL_MS),
  });
}
