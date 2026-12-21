/**
 * Le câblage de « Tu es où ? » (#23174) : le cache partagé du processus pour la demande scellée et la
 * fenêtre de paire, le client Redis NATIF pour la dernière position connue (strict : sans client,
 * chaque geste lève — jamais de repli mémoire pour une position sans TTL), la notification partagée.
 */
import { lazySharedLocationCache } from '../sharedLocation/sharedLocationLazyCache';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { getCacheStore } from '../CacheStore';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { LocationAskDeps } from './locationAsk';
import { locationAskNotifierOf } from './locationAskPush';
import { forgetKnownPositionsAfterGhost, settleKnownPositionsBetween, type LocationKnownReadDeps } from './locationKnownServed';
import type { LocationKnownKv } from './locationKnownStore';

const logger = enhancedLogger.child({ module: 'LocationAsk' });

const report = (error: unknown): void => {
  logger.error('[LOCATION_ASK] Error', { error: error instanceof Error ? error.message : 'unknown' });
};

const redis = () => {
  const client = getCacheStore().getNativeClient();
  if (client === null) throw new Error('Dernière position connue indisponible : aucun client Redis');
  return client;
};

export const redisLocationKnownKv: LocationKnownKv = {
  get: (key) => redis().get(key),
  mget: async (keys) => (keys.length === 0 ? [] : redis().mget(...keys)),
  set: async (key, value) => {
    await redis().set(key, value);
  },
  del: async (key) => {
    await redis().del(key);
  },
  addMember: async (key, member) => {
    await redis().sadd(key, member);
  },
  removeMember: async (key, member) => {
    await redis().srem(key, member);
  },
  members: (key) => redis().smembers(key),
};

const sharedCache: LocationAskDeps['cache'] = {
  get: (key) => getCacheStore().get(key),
  set: (key, value, ttlSeconds) => getCacheStore().set(key, value, ttlSeconds),
  del: (key) => getCacheStore().del(key),
  setnx: (key, value, ttlSeconds) => getCacheStore().setnx(key, value, ttlSeconds),
};

export function locationAskDepsOf(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined }): LocationAskDeps {
  return {
    prisma: params.prisma,
    cache: sharedCache,
    known: redisLocationKnownKv,
    held: lazySharedLocationCache,
    io: params.io,
    now: () => Date.now(),
    notify: locationAskNotifierOf({ prisma: params.prisma, notifications: getSharedNotificationService() ?? null }),
    report,
    defer: (work) => {
      setImmediate(() => {
        work().catch(report);
      });
    },
  };
}

export function locationKnownReadDepsOf(params: { readonly prisma: PrismaClient }): LocationKnownReadDeps {
  return { prisma: params.prisma, known: redisLocationKnownKv, now: () => Date.now(), report };
}

/**
 * L'effacement AU GESTE (#23174) : sans client Redis, aucune position connue n'a pu être gardée
 * (le magasin est strict), donc rien n'est à effacer. Un échec est rapporté, jamais levé : le geste
 * qui l'appelle (blocage, baisse, retrait, fantôme) n'en dépend pas, et la relecture reste le filet.
 */
const settle = async (report: (error: unknown) => void, effect: () => Promise<void>): Promise<void> => {
  try {
    if (!getCacheStore().getNativeClient?.()) return;
    await effect();
  } catch (error) {
    report(error);
  }
};

export function settleKnownPositionsAfter(
  params: { readonly prisma: PrismaClient; readonly report: (error: unknown) => void },
  pair: { readonly userA: string; readonly userB: string },
): Promise<void> {
  return settle(params.report, () => settleKnownPositionsBetween(locationKnownReadDepsOf(params), pair));
}

export function forgetKnownPositionsAfterGhostOf(params: { readonly prisma: PrismaClient; readonly report: (error: unknown) => void }, emitterId: string): Promise<void> {
  return settle(params.report, () => forgetKnownPositionsAfterGhost({ known: redisLocationKnownKv, prisma: params.prisma }, emitterId));
}
