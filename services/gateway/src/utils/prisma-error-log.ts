import { enhancedLogger } from './logger-enhanced';

const logger = enhancedLogger.child({ module: 'Prisma' });

/**
 * Prisma recopie dans l'erreur TOUS les arguments d'une écriture mal formée,
 * quel que soit son `errorFormat` : un contenu, une clé scellée. Le bloc
 * d'arguments s'ôte ; l'opération et la raison restent.
 */
export const withoutPrismaArguments = (text: string): string => text.replace(/\n\{\n[\s\S]*\n\}\n/, '\n');

/** La même erreur, sans valeur écrite, pour un journal. */
export function loggablePrismaError(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  const safe = new Error(withoutPrismaArguments(error.message));
  safe.name = error.name;
  safe.stack = error.stack && withoutPrismaArguments(error.stack);
  return safe;
}

/** La passerelle écrit elle-même les erreurs de Prisma. `minimal` : une seule forme du bloc d'arguments, jamais mêlée au code appelant. */
export const GATEWAY_PRISMA_OPTIONS = {
  errorFormat: 'minimal' as const,
  log: [{ level: 'warn' as const, emit: 'stdout' as const }, { level: 'error' as const, emit: 'event' as const }],
};
type PrismaErrorSource = { $on(event: 'error', listener: (event: { message: string; target: string }) => void): unknown };

export function logPrismaErrors<Client extends PrismaErrorSource>(client: Client): Client {
  client.$on('error', ({ message, target }) => logger.error('prisma error', undefined, { target, detail: withoutPrismaArguments(message) }));
  return client;
}
