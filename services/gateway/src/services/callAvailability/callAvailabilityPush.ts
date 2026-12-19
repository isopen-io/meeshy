/**
 * LE PUSH « DISPO POUR UN APPEL » (#18743) — un push SEUL, jamais une ligne `Notification` : le statut ne
 * survit pas à sa fin. Composé et traduit par le serveur dans la langue du destinataire
 * (`utils/recipient-language.ts`) : « Awa est dispo pour un appel » / « Jusqu’à 18:30 », l'heure dite dans le
 * fuseau de l'appareil du LECTEUR (`User.deviceTimeZone`) ; sans fuseau connu, aucune heure n'est inventée.
 * Un tap ouvre la conversation directe (`data.userId`). La fin manuelle remplace la bannière (même fil).
 *
 * Il ne compte comme LIVRÉ que si un appareil l'a reçu : la fin ne part que vers une bannière qui existe.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CALL_AVAILABILITY_CONFIG, CALL_AVAILABILITY_ENDED_PUSH_TYPE, CALL_AVAILABILITY_PUSH_TYPE } from '@meeshy/shared/types/call-availability';
import { canonicalTimeZone } from '@meeshy/shared/utils/local-time';
import { notificationString } from '@meeshy/shared/utils/notification-strings';
import type { SendPushOptions } from '../PushNotificationService';
import { CALL_AVAILABILITY_PUSH_CATEGORY } from '../notifications/push-header';
import { RECIPIENT_LANG_SELECT, recipientLanguage, type RecipientLanguagePrefs } from '../../utils/recipient-language';
import { sealedPseudonym } from '../../utils/secret-at-rest';
import type { CallAvailabilityPush, CallAvailabilityRelayDeps } from './callAvailabilityRelay';

export type CallAvailabilityPushDb = Pick<PrismaClient, 'user'>;
/** Le transport rend un résultat par appareil ; une liste VIDE dit que les préférences du destinataire l'ont retenu. */
export type CallAvailabilityPushSend = (options: SendPushOptions) => Promise<ReadonlyArray<{ readonly success: boolean }>>;

type Emitter = { readonly id: string; readonly username: string; readonly displayName: string | null };
type Reader = RecipientLanguagePrefs & { readonly id: string; readonly deviceTimeZone?: string | null };

const MINUTE_MS = 60_000;
const MAX_TTL_MS = CALL_AVAILABILITY_CONFIG.eveningMaxMinutes * MINUTE_MS;

/** Le fil OPAQUE d'un émetteur : stable d'un push à l'autre (remplacement), sans son identifiant. */
export const callAvailabilityThreadOf = (emitterId: string): string => `ca-${sealedPseudonym('call-availability.thread', emitterId).slice(0, 32)}`;

/** La fin, arrondie à la minute supérieure comme le statut servi, à l'heure du lecteur ; `null` sans fuseau connu. */
function endOf(until: string, lang: string, timeZone: string | null | undefined): string | null {
  const zone = timeZone ? canonicalTimeZone(timeZone) : null;
  if (zone === null) return null;
  const at = new Date(Math.ceil(Date.parse(until) / MINUTE_MS) * MINUTE_MS);
  try {
    return new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit', timeZone: zone }).format(at);
  } catch {
    return null;
  }
}

function textsOf(push: CallAvailabilityPush, lang: string, actor: string, reader: Reader): { readonly title: string; readonly body: string } {
  if (push.kind === 'ended') return { title: notificationString(lang, 'callAvailability.endedTitle', { actor }), body: notificationString(lang, 'callAvailability.endedBody') };
  const end = endOf(push.until, lang, reader.deviceTimeZone);
  return {
    title: notificationString(lang, 'callAvailability.availableTitle', { actor }),
    body: end === null ? notificationString(lang, 'callAvailability.nowBody') : notificationString(lang, 'callAvailability.untilBody', { end }),
  };
}

export function callAvailabilityPusherOf(params: { readonly prisma: CallAvailabilityPushDb; readonly send: CallAvailabilityPushSend; readonly now: () => number }): CallAvailabilityRelayDeps['push'] {
  return async (push: CallAvailabilityPush) => {
    const [reader, emitter] = await Promise.all([
      params.prisma.user.findUnique({ where: { id: push.readerId }, select: { id: true, deviceTimeZone: true, ...RECIPIENT_LANG_SELECT } }) as Promise<Reader | null>,
      params.prisma.user.findUnique({ where: { id: push.emitterId }, select: { id: true, username: true, displayName: true } }) as Promise<Emitter | null>,
    ]);
    if (reader === null || emitter === null) return false;
    const thread = callAvailabilityThreadOf(emitter.id);
    const remaining = Date.parse(push.until) - params.now();
    const delivered = await params.send({
      userId: push.readerId,
      bypassDnd: false,
      types: ['apns', 'fcm'],
      payload: {
        ...textsOf(push, recipientLanguage(reader, 'fr'), emitter.displayName?.trim() || emitter.username, reader),
        category: CALL_AVAILABILITY_PUSH_CATEGORY,
        collapseId: thread,
        threadId: thread,
        ttlMs: push.kind === 'available' ? Math.max(MINUTE_MS, Math.min(MAX_TTL_MS, remaining)) : MAX_TTL_MS,
        data: { type: push.kind === 'available' ? CALL_AVAILABILITY_PUSH_TYPE : CALL_AVAILABILITY_ENDED_PUSH_TYPE, userId: emitter.id },
      },
    });
    return delivered.some((result) => result.success);
  };
}
