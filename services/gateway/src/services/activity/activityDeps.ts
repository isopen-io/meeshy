/**
 * Le câblage du relais de mes pas du jour (#18750) : le cache de la batterie, rien d'autre — ni push,
 * ni contexte « en conversation » (aucune annonce SyncPill).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import type { ActivityRelayDeps } from './activityRelay';

export function activityRelayDepsOf(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined }): ActivityRelayDeps {
  return { prisma: params.prisma, cache: batteryRelayDepsOf(params).cache, io: params.io, now: () => Date.now() };
}
