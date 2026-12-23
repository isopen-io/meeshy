/**
 * Les notifications de « Tu vas bien ? » et « Dispo pour un appel ? » (`relationCheck.ts`, #25268) :
 *
 * - `ask` → `wellbeing_ask` (bouton « Je vais bien ») ou `call_ask` (« Oui, dispo » · « Appeler » ·
 *   « Pas maintenant ») : « Awa te demande si tu vas bien ». Les métadonnées portent `askId` (la
 *   cible des boutons) et `userId`, le demandeur — « Appeler » l'appelle. La ligne expire avec la
 *   demande (1 h).
 * - `answer` → `wellbeing_answered` (« Mina va bien », la demande ou le Bring arrêté) ou
 *   `call_ask_answered` (« Mina est dispo pour un appel » · « … n'est pas dispo pour le moment »).
 *
 * Titre et corps CADRÉS dans la langue du destinataire.
 */
import {
  RELATION_CHECK_NOTIFICATION_TYPES,
  RELATION_CHECK_TTL_SECONDS,
  type RelationCheckKind,
} from '@meeshy/shared/types/relation-check';
import type { RelationCheckNotificationMetadata } from '@meeshy/shared/types/notification';
import { notificationString, type NotificationStringKey } from '@meeshy/shared/utils/notification-strings';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import type { BatteryNotifier, BatteryPushDb } from '../battery/batteryPush';
import type { RelationCheckNotice } from './relationCheck';

type AnswerNotice = Extract<RelationCheckNotice, { readonly kind: 'answer' }>;
type Person = { readonly id: string; readonly username: string; readonly displayName: string | null; readonly avatar: string | null };

const PERSON_SELECT = { id: true, username: true, displayName: true, avatar: true } as const;
/** Une réponse reste lisible deux heures : au-delà, « dispo » ne dit plus rien. */
const ANSWER_TTL_SECONDS = 2 * 60 * 60;

const ASK_KEYS: Record<RelationCheckKind, { readonly action: NotificationStringKey; readonly body: NotificationStringKey }> = {
  wellbeing: { action: 'check.wellbeingAskAction', body: 'check.wellbeingAskBody' },
  call: { action: 'check.callAskAction', body: 'check.callAskBody' },
};

function fineBodyKey({ via, bringReply }: AnswerNotice): NotificationStringKey {
  if (via === 'ask') return 'check.fineAskBody';
  return bringReply === undefined ? 'check.fineBringBody' : 'check.fineBringReplyBody';
}

function answerKeys(notice: AnswerNotice): { readonly action: NotificationStringKey; readonly body: NotificationStringKey } {
  if (notice.answer === 'fine') return { action: 'check.fineAction', body: fineBodyKey(notice) };
  if (notice.answer === 'available') return { action: 'check.availableAction', body: 'check.availableBody' };
  return { action: 'check.notNowAction', body: 'check.notNowBody' };
}

export function relationCheckNotifierOf(params: {
  readonly prisma: BatteryPushDb;
  readonly notifications: BatteryNotifier | null;
  readonly now?: () => number;
}): (notice: RelationCheckNotice) => Promise<void> {
  const now = params.now ?? Date.now;
  return async (notice) => {
    if (params.notifications === null) return;
    const actorId = notice.kind === 'ask' ? notice.askerId : notice.answererId;
    const [recipient, actor] = await Promise.all([
      params.prisma.user.findUnique({ where: { id: notice.recipientId }, select: { id: true, ...RECIPIENT_LANG_SELECT } }),
      params.prisma.user.findUnique({ where: { id: actorId }, select: PERSON_SELECT }) as Promise<Person | null>,
    ]);
    if (recipient === null || actor === null) return;
    const lang = recipientLanguage(recipient, 'fr');
    const name = actor.displayName?.trim() || actor.username;
    const actorField = { id: actor.id, username: actor.username, displayName: name, avatar: actor.avatar };
    const types = RELATION_CHECK_NOTIFICATION_TYPES[notice.check];

    if (notice.kind === 'ask') {
      const keys = ASK_KEYS[notice.check];
      const metadata: RelationCheckNotificationMetadata = { action: 'view_profile', userId: actor.id, kind: notice.check, askId: notice.askId, via: 'ask' };
      await params.notifications.createNotification({
        userId: notice.recipientId,
        type: types.ask,
        priority: 'high',
        lang,
        title: `${name} ${notificationString(lang, keys.action)}`,
        content: notificationString(lang, keys.body),
        actor: actorField,
        context: {},
        metadata,
        collapseId: `${types.ask.replace(/_/g, '-')}-${actor.id}`,
        expiresAt: new Date(now() + RELATION_CHECK_TTL_SECONDS * 1000),
      });
      return;
    }

    const keys = answerKeys(notice);
    const metadata: RelationCheckNotificationMetadata = { action: 'view_profile', userId: actor.id, kind: notice.check, answer: notice.answer, via: notice.via };
    await params.notifications.createNotification({
      userId: notice.recipientId,
      type: types.answered,
      priority: notice.answer === 'available' ? 'high' : 'normal',
      lang,
      title: `${name} ${notificationString(lang, keys.action)}`,
      content: notificationString(lang, keys.body),
      actor: actorField,
      context: {},
      metadata,
      collapseId: `${types.answered.replace(/_/g, '-')}-${actor.id}`,
      expiresAt: new Date(now() + ANSWER_TTL_SECONDS * 1000),
    });
  };
}
