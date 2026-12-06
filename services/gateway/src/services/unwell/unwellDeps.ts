/**
 * Le câblage du relais « je ne me sens pas bien » (#18749) : le cache et le contexte « en conversation »
 * de la batterie (la même SyncPill), et le push SEUL par le service de push, sans ligne `Notification`.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { getPushNotificationService } from '../PushNotificationService';
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import { sleepRelayDepsOf } from '../sleep/sleepDeps';
import { unwellPusherOf } from './unwellPush';
import type { UnwellRelayDeps } from './unwellRelay';

export function unwellRelayDepsOf(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined }): UnwellRelayDeps {
  return {
    prisma: params.prisma,
    cache: batteryRelayDepsOf(params).cache,
    io: params.io,
    now: () => Date.now(),
    inConversation: sleepRelayDepsOf(params).inConversation,
    push: unwellPusherOf({ prisma: params.prisma, send: (options) => getPushNotificationService(params.prisma).sendToUser(options) }),
  };
}
