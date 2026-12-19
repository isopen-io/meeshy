/**
 * LES PUSHS DU SOS (#14148, #21115) — un push SEUL, jamais une ligne `Notification` : rien du SOS
 * ne survit à l'épisode, et la fin REMPLACE l'alerte sur l'écran verrouillé par le même `collapseId`.
 *
 * - `alert` (au lecteur) : « 🆘 SOS de <nom> », la catégorie de livraison du Bring — ni `pushEnabled`,
 *   ni Ne pas déranger, ni `soundEnabled` ne la retiennent (`push-delivery-preferences.ts`) —, la
 *   sonnerie d'urgence, `critical` quand Apple a accordé Critical Alerts (#17477), `time-sensitive`
 *   sinon. Jamais la position : elle ne se lit que dans l'app.
 * - `ended` (au lecteur) : alerte `passive` qui remplace la précédente.
 * - `ack` et `emergency` (à la personne) : « Awa arrive », « Personne n'a encore répondu » ; un SOS
 *   DISCRET n'en pousse AUCUN : une bannière, même muette, se lirait sur l'écran verrouillé par celui
 *   qui tient le téléphone. L'app les reçoit par le socket.
 *
 * Cadré dans la langue du destinataire (`utils/recipient-language.ts`). Le fil est OPAQUE
 * (pseudonyme HMAC de l'émetteur).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SOS_ALERT_PUSH_TYPE, SOS_CONFIG, SOS_ENDED_PUSH_TYPE } from '@meeshy/shared/types/sos';
import { notificationString } from '@meeshy/shared/utils/notification-strings';
import type { SendPushOptions } from '../PushNotificationService';
import { BRING_IOS_SOUND } from '@meeshy/shared/types/bring';
import { RECIPIENT_LANG_SELECT, recipientLanguage, type RecipientLanguagePrefs } from '../../utils/recipient-language';
import { sealedPseudonym } from '../../utils/secret-at-rest';
import type { SosPush, SosRelayDeps } from './sosRelay';

export type SosPushDb = Pick<PrismaClient, 'user'>;
/** Le transport rend un résultat par appareil ; une liste VIDE dit que rien n'est parti. */
export type SosPushSend = (options: SendPushOptions) => Promise<ReadonlyArray<{ readonly success: boolean }>>;

export const SOS_PUSH_CATEGORY = 'MEESHY_SOS';
/** Les types de l'accusé et du numéro d'urgence, vers la personne en SOS. */
export const SOS_ACK_PUSH_TYPE = 'sos_ack' as const;
export const SOS_EMERGENCY_PUSH_TYPE = 'sos_emergency_number' as const;

type Person = { readonly id: string; readonly username: string; readonly displayName: string | null };
type Recipient = RecipientLanguagePrefs & { readonly id: string };

const LIVE_MS = SOS_CONFIG.liveMinutes * 60_000;

/** Le fil OPAQUE d'un émetteur : stable d'un push à l'autre (remplacement), sans son identifiant. */
export const sosThreadOf = (emitterId: string): string => `sos-${sealedPseudonym('sos.thread', emitterId).slice(0, 32)}`;

const nameOf = (person: Person): string => person.displayName?.trim() || person.username;

type Built = Pick<SendPushOptions, 'bypassDnd'> & { readonly payload: SendPushOptions['payload'] };

function build(push: SosPush, lang: string, emitter: Person, acker: Person | null, criticalAlerts: boolean): Built {
  const actor = nameOf(emitter);
  const thread = sosThreadOf(emitter.id);
  const common = { collapseId: thread, threadId: thread, ttlMs: LIVE_MS } as const;
  if (push.kind === 'alert') {
    return {
      bypassDnd: true,
      payload: {
        title: notificationString(lang, 'sos.alertTitle', { actor }),
        body: notificationString(lang, 'sos.alertBody', { actor }),
        sound: BRING_IOS_SOUND,
        interruptionLevel: criticalAlerts ? 'critical' : 'time-sensitive',
        ...(criticalAlerts ? { criticalSound: { volume: 1 } } : {}),
        category: SOS_PUSH_CATEGORY,
        ...common,
        data: { type: SOS_ALERT_PUSH_TYPE, userId: emitter.id, discreet: String(push.discreet) },
      },
    };
  }
  if (push.kind === 'ended') {
    return {
      bypassDnd: true,
      payload: {
        title: notificationString(lang, 'sos.endedTitle'),
        body: notificationString(lang, 'sos.endedBody', { actor }),
        interruptionLevel: 'passive',
        ...common,
        data: { type: SOS_ENDED_PUSH_TYPE, userId: emitter.id },
      },
    };
  }
  const quiet = { interruptionLevel: 'time-sensitive' as const };
  if (push.kind === 'ack') {
    const who = acker ? nameOf(acker) : '';
    return {
      bypassDnd: true,
      payload: {
        title: notificationString(lang, push.ack?.kind === 'coming' ? 'sos.ackComing' : 'sos.ackSeen', { actor: who }),
        body: '',
        ...quiet,
        ...common,
        data: { type: SOS_ACK_PUSH_TYPE, userId: push.ack?.userId ?? '', kind: push.ack?.kind ?? 'seen' },
      },
    };
  }
  return {
    bypassDnd: true,
    payload: {
      title: notificationString(lang, 'sos.emergencyTitle'),
      body: notificationString(lang, 'sos.emergencyBody'),
      ...quiet,
      ...common,
      data: { type: SOS_EMERGENCY_PUSH_TYPE },
    },
  };
}

const PERSON_SELECT = { id: true, username: true, displayName: true } as const;

export function sosPusherOf(params: { readonly prisma: SosPushDb; readonly send: SosPushSend; readonly criticalAlerts: boolean }): SosRelayDeps['push'] {
  return async (push: SosPush) => {
    if (push.discreet && (push.kind === 'ack' || push.kind === 'emergency')) return false;
    const [recipient, emitter, acker] = await Promise.all([
      params.prisma.user.findUnique({ where: { id: push.toUserId }, select: { id: true, ...RECIPIENT_LANG_SELECT } }) as Promise<Recipient | null>,
      params.prisma.user.findUnique({ where: { id: push.emitterId }, select: PERSON_SELECT }) as Promise<Person | null>,
      push.ack ? (params.prisma.user.findUnique({ where: { id: push.ack.userId }, select: PERSON_SELECT }) as Promise<Person | null>) : Promise.resolve(null),
    ]);
    if (recipient === null || emitter === null) return false;
    const built = build(push, recipientLanguage(recipient, 'fr'), emitter, acker, params.criticalAlerts);
    const delivered = await params.send({ userId: push.toUserId, types: ['apns', 'fcm'], ...built });
    return delivered.some((result) => result.success);
  };
}
