/**
 * Les deux notifications de « Tu as la charge ? » (`batteryAsk.ts`) :
 *
 * - `ask` → `device_battery_ask`, catégorie `MEESHY_BATTERY_ASK` (actions « Oui » / « Non ») :
 *   « X demande si tu as la charge ». Les métadonnées portent `askId` (la cible des actions) et
 *   le niveau du demandeur, posé sur son avatar dans la modale.
 * - `answer` → `device_battery` (`batteryKind: 'answer'`) : « Y a de la charge · Batterie à 64 % ».
 *
 * Titre et corps CADRÉS dans la langue du destinataire. Aucune ne survit à la demande : la ligne
 * expire avec elle (`BATTERY_ASK_TTL_SECONDS`), la réponse avec l'état (24 h). Aucun historique.
 */
import { BATTERY_ASK_TTL_SECONDS, BATTERY_CONFIG } from '@meeshy/shared/types/battery';
import type { DeviceBatteryNotificationMetadata } from '@meeshy/shared/types/notification';
import { notificationString } from '@meeshy/shared/utils/notification-strings';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import type { BatteryAskNotice } from './batteryAsk';
import type { BatteryNotifier, BatteryPushDb } from './batteryPush';

type Person = { readonly id: string; readonly username: string; readonly displayName: string | null; readonly avatar: string | null };

const PERSON_SELECT = { id: true, username: true, displayName: true, avatar: true } as const;

export function batteryAskNotifierOf(params: {
  readonly prisma: BatteryPushDb;
  readonly notifications: BatteryNotifier | null;
  readonly now?: () => number;
}): (notice: BatteryAskNotice) => Promise<void> {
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
      const metadata: DeviceBatteryNotificationMetadata = {
        action: 'view_profile',
        userId: actor.id,
        batteryKind: 'ask',
        askId: notice.askId,
        ...(notice.askerBattery ? { level: notice.askerBattery.level, charging: notice.askerBattery.charging } : {}),
      };
      await params.notifications.createNotification({
        userId: notice.recipientId,
        type: 'device_battery_ask',
        priority: 'high',
        lang,
        title: `${name} ${notificationString(lang, 'battery.askAction')}`,
        content: notificationString(lang, 'battery.askBody'),
        actor: actorField,
        context: {},
        metadata,
        collapseId: `battery-ask-${actor.id}`,
        expiresAt: new Date(now() + BATTERY_ASK_TTL_SECONDS * 1000),
      });
      return;
    }

    const metadata: DeviceBatteryNotificationMetadata = {
      action: 'view_profile',
      userId: actor.id,
      batteryKind: 'answer',
      answer: notice.answer,
      level: notice.battery.level,
      charging: notice.battery.charging,
    };
    await params.notifications.createNotification({
      userId: notice.recipientId,
      type: 'device_battery',
      priority: 'normal',
      lang,
      title: `${name} ${notificationString(lang, notice.answer === 'yes' ? 'battery.answerYesAction' : 'battery.answerNoAction')}`,
      content: notificationString(lang, 'battery.levelBody', { count: notice.battery.level }),
      actor: actorField,
      context: {},
      metadata,
      collapseId: `battery-${actor.id}`,
      expiresAt: new Date(now() + BATTERY_CONFIG.stateTtlSeconds * 1000),
    });
  };
}
