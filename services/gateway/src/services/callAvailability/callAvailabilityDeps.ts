/**
 * Le câblage du relais « dispo pour un appel » (#18743) : le cache et le contexte « en conversation » des
 * états d'appareil (la même SyncPill), et le push SEUL par le service de push, sans ligne `Notification`.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { getPushNotificationService } from '../PushNotificationService';
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import { sleepRelayDepsOf } from '../sleep/sleepDeps';
import { callAvailabilityPusherOf } from './callAvailabilityPush';
import { refreshCallAvailabilityAudience, type CallAvailabilityRelayDeps } from './callAvailabilityRelay';

export function callAvailabilityRelayDepsOf(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined }): CallAvailabilityRelayDeps {
  const now = (): number => Date.now();
  return {
    prisma: params.prisma,
    cache: batteryRelayDepsOf(params).cache,
    io: params.io,
    now,
    inConversation: sleepRelayDepsOf(params).inConversation,
    push: callAvailabilityPusherOf({ prisma: params.prisma, now, send: (options) => getPushNotificationService(params.prisma).sendToUser(options) }),
  };
}

/**
 * Le MODE FANTÔME global vient de changer (#19203) : « dispo pour un appel » le suit, chez toute son
 * audience. Best-effort, jamais levant : le fantôme est déjà écrit, et le statut s'éteint de lui-même.
 */
export async function refreshCallAvailabilityAfterGhost(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined; readonly report: (error: unknown) => void }, userId: string): Promise<void> {
  try {
    await refreshCallAvailabilityAudience(callAvailabilityRelayDepsOf(params), userId);
  } catch (error) {
    params.report(error);
  }
}
