/**
 * Le câblage du relais du téléphone injoignable (#18737), sur le modèle de `battery/batteryDeps.ts` :
 * il reprend le cache, le contexte « en conversation », le téléphone suivi et sa connexion de la
 * batterie — c'est le MÊME téléphone —, et y ajoute la sonde silencieuse et la cause probable.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { PHONE_PROBE_PUSH_TYPE, PHONE_REACHABILITY_NOTIFICATION_TYPE } from '@meeshy/shared/types/phone-reachability';
import { getPushNotificationService } from '../PushNotificationService';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import { retractNotificationsMatching, type NotificationRetractionAnnouncer } from '../notifications/retractNotificationsMatching';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { isViewingAnyConversation } from '../../socketio/conversationViewingProbe';
import { batteryContextReaderOf } from '../battery/batteryContext';
import { batteryRelayDepsOf, isTrackedBatteryDeviceConnected, trackedBatterySession } from '../battery/batteryDeps';
import { readBatteryRecord } from '../battery/batteryStore';
import { phoneReachabilityPusherOf } from './phoneReachabilityPush';
import type { PhoneReachabilityPair, PhoneReachabilityRelayDeps } from './phoneReachabilityRelay';

/** La sonde SILENCIEUSE : aucun titre, aucun corps, aucun nom — seulement « réponds ». */
export async function probePhone(prisma: PrismaClient, emitterId: string, requestedAt: string): Promise<void> {
  await getPushNotificationService(prisma).sendToUser({
    userId: emitterId,
    bypassDnd: true,
    types: ['apns', 'fcm'],
    platforms: ['ios', 'android'],
    payload: { title: '', body: '', silent: true, data: { type: PHONE_PROBE_PUSH_TYPE, requestedAt } },
  });
}

export type RetractionAnnouncer = NotificationRetractionAnnouncer;

/**
 * Les notifications de type `type` d'un émetteur chez un lecteur : SUPPRIMÉES, puis ANNONCÉES par le
 * service de notification (`notification:deleted` sur les appareils connectés, push de révocation
 * `notification_revoked` sur les autres) — la bannière déjà affichée et la cloche s'effacent aussi.
 * Le geste lui-même est `retractNotificationsMatching` (#23359), partagé avec l'alerte de proximité entre
 * Sangs. Partagé ici par le téléphone injoignable, l'inactivité et la question de bien-être.
 */
export async function retractPairNotifications(
  prisma: Pick<PrismaClient, 'notification'>,
  announcer: RetractionAnnouncer | null,
  type: string,
  pairs: readonly PhoneReachabilityPair[],
): Promise<void> {
  if (pairs.length === 0) return;
  const filter = { type, $or: pairs.map((pair) => ({ userId: { $oid: pair.readerId }, 'actor.id': pair.emitterId })) };
  await retractNotificationsMatching(prisma, announcer, { filter });
}

/** Les notifications d'injoignabilité d'un émetteur chez un lecteur. */
export function retractPhoneReachabilityNotifications(
  prisma: Pick<PrismaClient, 'notification'>,
  announcer: RetractionAnnouncer | null,
  pairs: readonly PhoneReachabilityPair[],
): Promise<void> {
  return retractPairNotifications(prisma, announcer, PHONE_REACHABILITY_NOTIFICATION_TYPE, pairs);
}

/**
 * Le TÉLÉPHONE suivi, et lui seul : à la différence de la batterie, un compte sans téléphone
 * reconnu n'a rien à surveiller — un ordinateur fermé n'est pas un téléphone injoignable.
 */
export async function isTrackedPhone(prisma: PrismaClient, params: { readonly userId: string; readonly sessionId: string | null; readonly now: Date }): Promise<boolean> {
  const tracked = await trackedBatterySession(prisma, params);
  return tracked !== null && tracked === params.sessionId;
}

const LOW_PHASES: ReadonlySet<string> = new Set(['critical', 'off']);

export function phoneReachabilityRelayDepsOf(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined }): PhoneReachabilityRelayDeps {
  const battery = batteryRelayDepsOf(params);
  return {
    prisma: params.prisma,
    cache: battery.cache,
    io: params.io,
    now: () => Date.now(),
    context: batteryContextReaderOf({ prisma: params.prisma, isViewing: isViewingAnyConversation }),
    push: phoneReachabilityPusherOf({
      prisma: params.prisma,
      notifications: getSharedNotificationService() ?? null,
      replacePrevious: (pair) => retractPhoneReachabilityNotifications(params.prisma, getSharedNotificationService() ?? null, [pair]),
    }),
    probe: (emitterId) => probePhone(params.prisma, emitterId, new Date().toISOString()),
    isTrackedDevice: ({ userId, sessionId }) => isTrackedPhone(params.prisma, { userId, sessionId, now: new Date() }),
    trackedSession: (userId) => trackedBatterySession(params.prisma, { userId, now: new Date() }),
    trackedDeviceConnected: (userId) => isTrackedBatteryDeviceConnected({ prisma: params.prisma, io: params.io, userId, now: new Date() }),
    batteryLow: async (userId) => LOW_PHASES.has((await readBatteryRecord(battery.cache, userId))?.episode.phase ?? 'normal'),
    retractPushes: (pairs) => retractPhoneReachabilityNotifications(params.prisma, getSharedNotificationService() ?? null, pairs),
  };
}
