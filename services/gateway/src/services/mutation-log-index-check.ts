/**
 * L'idempotence des écritures tient à UN index unique de `mutation_logs` (#8682). Sans lui, dix requêtes de même clé
 * s'exécutent dix fois et rendent toutes une réussite. Il se pose par migration, jamais ici : le démarrage le DIT, sans
 * attendre la réponse ni s'arrêter.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../utils/logger-enhanced';
import { loggablePrismaError } from '../utils/prisma-error-log';

const logger = enhancedLogger.child({ module: 'MutationLogIndex' });

const COLLECTION = 'mutation_logs';
const KEY = JSON.stringify({ userId: 1, clientMutationId: 1 });
const MIGRATION = '2026-05-11-mutation-log.mongodb.js';

type Index = { readonly key: object; readonly unique?: boolean; readonly partialFilterExpression?: object };

const arbitrates = (index: Index): boolean =>
  index.unique === true && index.partialFilterExpression === undefined && JSON.stringify(index.key) === KEY;

export async function warnWithoutMutationLogIndex(prisma: Pick<PrismaClient, '$runCommandRaw'>): Promise<void> {
  try {
    const { cursor } = await prisma.$runCommandRaw({ listIndexes: COLLECTION }) as unknown as { readonly cursor: { readonly firstBatch: readonly Index[] } };
    if (cursor.firstBatch.some(arbitrates)) return;
    logger.warn('unique index (userId, clientMutationId) missing: a replayed write runs again, run the migration', { collection: COLLECTION, migration: MIGRATION });
  } catch (error) {
    logger.warn('unique index (userId, clientMutationId) not checked', { collection: COLLECTION, migration: MIGRATION, error: loggablePrismaError(error) });
  }
}
