/**
 * Le câblage de « Tu vas bien ? » et « Dispo pour un appel ? » (#25268) : le cache partagé du processus
 * pour la demande scellée, la fenêtre de paire et la marque « répondue » ; la notification partagée.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { getCacheStore } from '../CacheStore';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { RelationCheckDeps } from './relationCheck';
import { relationCheckNotifierOf } from './relationCheckPush';

const logger = enhancedLogger.child({ module: 'RelationCheck' });

const report = (error: unknown): void => {
  logger.error('[RELATION_CHECK] Error', { error: error instanceof Error ? error.message : 'unknown' });
};

const sharedCache: RelationCheckDeps['cache'] = {
  get: (key) => getCacheStore().get(key),
  set: (key, value, ttlSeconds) => getCacheStore().set(key, value, ttlSeconds),
  del: (key) => getCacheStore().del(key),
  setnx: (key, value, ttlSeconds) => getCacheStore().setnx(key, value, ttlSeconds),
};

export function relationCheckDepsOf(params: { readonly prisma: PrismaClient }): RelationCheckDeps {
  return {
    prisma: params.prisma,
    cache: sharedCache,
    now: () => Date.now(),
    notify: relationCheckNotifierOf({ prisma: params.prisma, notifications: getSharedNotificationService() ?? null }),
    report,
    defer: (work) => {
      setImmediate(() => {
        work().catch(report);
      });
    },
  };
}
