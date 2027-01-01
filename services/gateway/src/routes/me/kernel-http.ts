/** Ce que les routes du coffre et celles des dépôts (#25158) partagent : qui appelle, les services, les refus. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { KERNEL_DEPOSITS_CAPABILITY_HEADER } from '@meeshy/shared/types/kernel-deposit';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import { processKernelOpaqueServer, type KernelOpaqueServer } from '../../services/kernel/KernelOpaqueServer';
import { KERNEL_MAX_PART_BYTES, KernelVaultService, type KernelSideEffects } from '../../services/kernel/KernelVaultService';
import { kernelDepositGate } from '../../services/kernel/kernel-deposit-gate';
import { processKernelEffects } from '../../services/kernel/kernel-effects';
import { kernelExportRight, type KernelExportRight } from '../../services/kernel/kernel-export-right';
import { KernelServiceError, kernelRetryLater, type KernelError } from '../../services/kernel/kernel-errors';
import { isWriteConflict } from '../../services/kernel/kernel-writes';
import { processMediaObjectStores } from '../../services/storage/objects/mediaObjectStoreFactory';
import type { MediaObjectStore } from '../../services/storage/objects/MediaObjectStore';
import { sendError, sendInternalError } from '../../utils/response.js';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { loggablePrismaError } from '../../utils/prisma-error-log';

const logger = enhancedLogger.child({ module: 'KernelRoutes' });

export interface KernelRoutesOptions {
  /** Injectés par les tests ; sinon ceux du processus. */
  readonly opaque?: KernelOpaqueServer | null;
  readonly effects?: KernelSideEffects;
  readonly store?: MediaObjectStore;
  readonly destroyAt?: number;
  readonly now?: () => Date;
  readonly depositsEnabled?: () => boolean;
  readonly mayExport?: KernelExportRight;
}

/** `service` nul : cette passerelle n'a pas de serveur OPAQUE, tout répond 503. */
export function kernelRuntime(fastify: FastifyInstance, options: KernelRoutesOptions) {
  const opaque = options.opaque === undefined ? processKernelOpaqueServer() : options.opaque;
  const store = options.store ?? processMediaObjectStores().store;
  const effects = options.effects ?? processKernelEffects(fastify, store);
  if (!opaque) return { store, effects, service: null, depositsEnabled: () => false };
  const { destroyAt, now, depositsEnabled = kernelDepositGate(fastify.prisma).enabled, mayExport = kernelExportRight(fastify.prisma) } = options;
  return { store, effects, service: new KernelVaultService({ prisma: fastify.prisma as never, opaque, effects, destroyAt, now, depositsEnabled, mayExport }), depositsEnabled };
}

/** Les parts chiffrées arrivent en octets bruts, 8 Mio au plus chacune. */
export function acceptKernelParts(fastify: FastifyInstance): void {
  fastify.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: KERNEL_MAX_PART_BYTES }, (_request, body, done) => done(null, body));
}

export const partsArePresent = (store: MediaObjectStore) => async (item: { readonly storageKey: string; readonly partCount: number }): Promise<boolean> => {
  for (let i = 0; i < item.partCount; i++) if (!(await store.head(`${item.storageKey}/${i}`))) return false;
  return true;
};

const ERROR_STATUS: Record<KernelError, number> = {
  NO_VAULT: 404,
  VAULT_EXISTS: 409,
  VAULT_DESTROYED: 410,
  LOCKED: 423,
  ATTEMPT_IN_PROGRESS: 409,
  NO_ATTEMPT: 409,
  WRONG_CODE: 400,
  CATEGORY_NOT_OWN_CODE: 400,
  SESSION_REQUIRED: 403,
  QUOTA_EXCEEDED: 409,
  INVALID_INPUT: 400,
  UNAVAILABLE: 503,
  DEPOSIT_CODE_REQUIRED: 403,
  DEPOSIT_TOKEN_INVALID: 403,
  DEPOSIT_KEY_MISMATCH: 409,
  DEPOSIT_NOT_READY: 409,
  DEPOSIT_IN_PROGRESS: 409,
  DEPOSIT_SETTING_CONFLICT: 409,
  DEPOSIT_INBOX_FULL: 409,
  DEPOSIT_BUDGET_EXCEEDED: 429,
};

/** Un en-tête à valeur unique, 256 caractères au plus. */
export function headerOf(request: FastifyRequest, name: string): string | null {
  const raw = request.headers[name.toLowerCase()];
  return typeof raw === 'string' && raw.length > 0 && raw.length <= 256 ? raw : null;
}

function userIdOf(request: FastifyRequest): string | null {
  const ctx = (request as unknown as UnifiedAuthRequest).authContext;
  return ctx?.isAuthenticated && ctx.registeredUser ? ctx.registeredUser.id : null;
}

/** Changer de code, essais compris : bien plus qu'il n'en faut à une personne, bien trop peu pour parcourir les codes. */
export const KERNEL_CODE_CHANGES_PER_HOUR = 20;

/** Par compte, sur chacune des deux étapes. Un compteur en panne refuse : cette borne garde le code en vigueur. */
export const codeChangeRateLimit = () => ({
  max: KERNEL_CODE_CHANGES_PER_HOUR,
  timeWindow: '1 hour',
  hook: 'preHandler' as const,
  skipOnError: false,
  keyGenerator: (request: FastifyRequest) => `kernel:code-change:${userIdOf(request) ?? request.ip}`,
  errorResponseBuilder: () => ({ success: false, error: 'Too many code changes. Try again later.', code: 'KERNEL_TOO_MANY_CODE_CHANGES', statusCode: 429 }),
});

type KernelCall<S> = {
  readonly userId: string;
  readonly session: string | null;
  /** Ce client sait lire un élément ajouté sans code. */
  readonly deposits: boolean;
  readonly service: S;
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
};

/** Enveloppe commune : compte connecté, service disponible, erreurs typées. */
export const kernelHandler = <S>(service: S | null) => (run: (call: KernelCall<S>) => Promise<unknown>) => async (request: FastifyRequest, reply: FastifyReply) => {
  reply.header('Cache-Control', 'no-store');
  if (!service) return sendError(reply, 503, 'My Kernel is not available', { code: 'KERNEL_UNAVAILABLE' });
  const userId = userIdOf(request);
  if (!userId) return sendError(reply, 401, 'Authentication required', { code: 'UNAUTHORIZED' });
  try {
    const deposits = headerOf(request, KERNEL_DEPOSITS_CAPABILITY_HEADER) === '1';
    return await run({ userId, session: headerOf(request, 'X-Kernel-Session'), deposits, service, request, reply });
  } catch (error) {
    const refusal = isWriteConflict(error) ? kernelRetryLater() : error;
    if (refusal instanceof KernelServiceError) {
      const { code, details } = refusal;
      if (typeof details.retryAfter === 'number') reply.header('Retry-After', String(details.retryAfter));
      return sendError(reply, ERROR_STATUS[code], code, { code: `KERNEL_${code}`, details });
    }
    logger.error('kernel route failed', loggablePrismaError(error));
    return sendInternalError(reply, 'Kernel operation failed');
  }
};
