/**
 * Le câblage du relais du SOS (#14148, #21115), sur le modèle de `fallDetection/fallDeps.ts` : le
 * cache de la batterie, et le push qui part SEUL par le service de push (aucune ligne `Notification`),
 * `critical` quand Apple a accordé Critical Alerts (`APNS_CRITICAL_ALERTS_ENABLED`, #17477).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { getPushNotificationService } from '../PushNotificationService';
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import { criticalAlertsGranted } from '../bring/bringPush';
import { sosPusherOf } from './sosPush';
import type { SosRelayDeps } from './sosRelay';

export function sosRelayDepsOf(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined }): SosRelayDeps {
  return {
    prisma: params.prisma,
    cache: batteryRelayDepsOf(params).cache,
    io: params.io,
    now: () => Date.now(),
    push: sosPusherOf({
      prisma: params.prisma,
      criticalAlerts: criticalAlertsGranted(),
      send: (options) => getPushNotificationService(params.prisma).sendToUser(options),
    }),
  };
}
