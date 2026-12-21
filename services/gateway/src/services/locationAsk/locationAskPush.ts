/**
 * Les deux notifications de « Tu es où ? » (`locationAsk.ts`, #23174) :
 *
 * - `ask` → `location_ask`, catégorie `MEESHY_LOCATION_ASK` (actions « Oui » / « Non ») :
 *   « Awa te demande où tu es ». Les métadonnées portent `askId` (la cible des actions) et
 *   `userId`, le demandeur. La ligne expire avec la demande (15 min).
 * - `answer` → `location_ask_answered` : « Mina t'a envoyé sa position » ou « … n'a pas partagé ».
 *
 * Titre et corps CADRÉS dans la langue du destinataire. AUCUNE coordonnée ne voyage dans une
 * notification : la position arrive par la socket et la carte, jamais par l'écran verrouillé.
 */
import {
  LOCATION_ASK_ANSWERED_NOTIFICATION_TYPE,
  LOCATION_ASK_NOTIFICATION_TYPE,
  LOCATION_ASK_TTL_SECONDS,
} from '@meeshy/shared/types/location-ask';
import type { LocationAskNotificationMetadata } from '@meeshy/shared/types/notification';
import { notificationString } from '@meeshy/shared/utils/notification-strings';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import type { BatteryNotifier, BatteryPushDb } from '../battery/batteryPush';
import type { LocationAskNotice } from './locationAsk';

type Person = { readonly id: string; readonly username: string; readonly displayName: string | null; readonly avatar: string | null };

const PERSON_SELECT = { id: true, username: true, displayName: true, avatar: true } as const;
/** La réponse reste lisible une journée dans le centre de notifications ; la position, elle, est sur la carte. */
const ANSWER_TTL_SECONDS = 24 * 60 * 60;

export function locationAskNotifierOf(params: {
  readonly prisma: BatteryPushDb;
  readonly notifications: BatteryNotifier | null;
  readonly now?: () => number;
}): (notice: LocationAskNotice) => Promise<void> {
  const now = params.now ?? Date.now;
  return async (notice) => {
    if (params.notifications === null) return;
    const actorId = notice.kind === 'ask' ? notice.asker.id : notice.answererId;
    const [recipient, actor] = await Promise.all([
      params.prisma.user.findUnique({ where: { id: notice.recipientId }, select: { id: true, ...RECIPIENT_LANG_SELECT } }),
      params.prisma.user.findUnique({ where: { id: actorId }, select: PERSON_SELECT }) as Promise<Person | null>,
    ]);
    if (recipient === null || actor === null) return;
    const lang = recipientLanguage(recipient, 'fr');
    const name = actor.displayName?.trim() || actor.username;
    const actorField = { id: actor.id, username: actor.username, displayName: name, avatar: actor.avatar };

    if (notice.kind === 'ask') {
      const metadata: LocationAskNotificationMetadata = { action: 'view_profile', userId: actor.id, askId: notice.askId };
      await params.notifications.createNotification({
        userId: notice.recipientId,
        type: LOCATION_ASK_NOTIFICATION_TYPE,
        priority: 'high',
        lang,
        title: `${name} ${notificationString(lang, 'location.askAction')}`,
        content: notificationString(lang, 'location.askBody'),
        actor: actorField,
        context: {},
        metadata,
        collapseId: `location-ask-${actor.id}`,
        expiresAt: new Date(now() + LOCATION_ASK_TTL_SECONDS * 1000),
      });
      return;
    }

    const yes = notice.answer === 'yes';
    const metadata: LocationAskNotificationMetadata = { action: 'view_profile', userId: actor.id, answer: notice.answer };
    await params.notifications.createNotification({
      userId: notice.recipientId,
      type: LOCATION_ASK_ANSWERED_NOTIFICATION_TYPE,
      priority: 'normal',
      lang,
      title: `${name} ${notificationString(lang, yes ? 'location.askYesAction' : 'location.askNoAction')}`,
      content: notificationString(lang, yes ? 'location.askYesBody' : 'location.askNoBody'),
      actor: actorField,
      context: {},
      metadata,
      collapseId: `location-ask-answered-${actor.id}`,
      expiresAt: new Date(now() + ANSWER_TTL_SECONDS * 1000),
    });
  };
}
