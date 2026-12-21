/**
 * Le câblage du relais du sommeil (#18740) : le cache et le contexte « en conversation » de la batterie
 * (la même SyncPill), et le téléphone suivi — seul lui DÉDUIT. Rien d'autre de la batterie n'entre ici :
 * le serveur ne lit ni la charge ni le niveau pour deviner un sommeil.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { BATTERY_CONFIG } from '@meeshy/shared/types/battery';
import { batteryReaderInConversation } from '@meeshy/shared/utils/battery-episode';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { isViewingAnyConversation } from '../../socketio/conversationViewingProbe';
import { batteryContextReaderOf } from '../battery/batteryContext';
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import { isTrackedPhone } from '../phoneReachability/phoneReachabilityDeps';
import type { SleepRelayDeps } from './sleepRelay';

export function sleepRelayDepsOf(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined }): SleepRelayDeps {
  const context = batteryContextReaderOf({ prisma: params.prisma, isViewing: isViewingAnyConversation });
  return {
    prisma: params.prisma,
    cache: batteryRelayDepsOf(params).cache,
    io: params.io,
    now: () => Date.now(),
    inConversation: async ({ emitterId, readerIds }) => {
      const now = new Date();
      const contexts = await context({ emitterId, readerIds, now });
      return new Set(readerIds.filter((id) => {
        const reader = contexts.get(id);
        return batteryReaderInConversation(
          { now: now.toISOString(), roomOpen: reader?.roomOpen ?? false, lastExchangeAt: reader?.lastExchangeAt ?? null, awaitingReply: reader?.awaitingReply ?? false },
          BATTERY_CONFIG,
        );
      }));
    },
    isTrackedDevice: ({ userId, sessionId }) => isTrackedPhone(params.prisma, { userId, sessionId, now: new Date() }),
  };
}
