/**
 * Le câblage du relais du mode de déplacement (#18742) : le cache de la batterie et le téléphone SUIVI —
 * seul lui rapporte le mode, sans quoi un téléphone et une tablette le feraient osciller. Rien d'autre de
 * la batterie n'entre ici.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import { isTrackedPhone } from '../phoneReachability/phoneReachabilityDeps';
import { refreshMotionAudience, type MotionRelayDeps } from './motionRelay';

export function motionRelayDepsOf(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined }): MotionRelayDeps {
  return {
    prisma: params.prisma,
    cache: batteryRelayDepsOf(params).cache,
    io: params.io,
    now: () => Date.now(),
    isTrackedDevice: ({ userId, sessionId }) => isTrackedPhone(params.prisma, { userId, sessionId, now: new Date() }),
  };
}

/**
 * Le VOILE de la position vient de changer (fantôme global ou ciblé, #19203, #13937) : le mode de
 * déplacement le suit. Best-effort, jamais levant ; l'état expire de lui-même en 30 min au plus.
 */
export async function refreshMotionAfterVeil(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined; readonly report: (error: unknown) => void }, userId: string): Promise<void> {
  try {
    await refreshMotionAudience(motionRelayDepsOf(params), userId);
  } catch (error) {
    params.report(error);
  }
}
