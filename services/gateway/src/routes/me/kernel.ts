/**
 * `/me/kernel/*` — My Kernel, le coffre privé chiffré de bout en bout
 * (conception docs/product/kernel-attachements/conception.md § 6.2).
 *
 * Aucune route ne voit le code ni le contenu : les échanges OPAQUE ne
 * transportent que des messages du protocole, les éléments n'arrivent que
 * chiffrés (manifeste et parts). La session d'ouverture voyage dans l'en-tête
 * `X-Kernel-Session` (15 min glissantes) ; elle ne remplace jamais la session
 * du compte, qui reste exigée (`fastify.authenticate`).
 *
 * Statuts : jamais 401 pour un coffre — les clients lisent 401 comme une session
 * de COMPTE expirée (refresh puis déconnexion, cf. `delete-account.ts`). Un
 * mauvais code rend 400 `KERNEL_WRONG_CODE`, un coffre fermé 403
 * `KERNEL_SESSION_REQUIRED`, une pause 423, un coffre détruit 410.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import { processKernelOpaqueServer, type KernelOpaqueServer } from '../../services/kernel/KernelOpaqueServer';
import {
  KERNEL_MAX_PART_BYTES,
  KernelServiceError,
  KernelVaultService,
  isKernelFolder,
  isKernelTarget,
  kernelOrigin,
  type KernelSideEffects,
} from '../../services/kernel/KernelVaultService';
import { kernelAttemptContextFrom, partialIp, processKernelEffects } from '../../services/kernel/kernel-effects';
import { kernelJournalTypes } from '../../services/kernel/kernel-journal';
import { KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS, createKernelDestroyAttempts, kernelDestroyRefusal } from '../../services/kernel/kernel-destroy-password';
import { processMediaObjectStores } from '../../services/storage/objects/mediaObjectStoreFactory';
import type { MediaObjectStore } from '../../services/storage/objects/MediaObjectStore';
import { sendError, sendInternalError, sendSuccess } from '../../utils/response.js';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { loggablePrismaError } from '../../utils/prisma-error-log';
import { validatePagination } from '../../utils/pagination';

const logger = enhancedLogger.child({ module: 'KernelRoutes' });

export interface KernelRoutesOptions {
  /** Injectés par les tests ; sinon ceux du processus. */
  readonly opaque?: KernelOpaqueServer | null;
  readonly effects?: KernelSideEffects;
  readonly store?: MediaObjectStore;
  readonly destroyAt?: number;
  readonly now?: () => Date;
}

const ERROR_STATUS: Record<string, number> = {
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
};

function kernelSessionOf(request: FastifyRequest): string | null {
  const raw = request.headers['x-kernel-session'];
  return typeof raw === 'string' && raw.length > 0 && raw.length <= 256 ? raw : null;
}

function userIdOf(request: FastifyRequest): string | null {
  const ctx = (request as unknown as UnifiedAuthRequest).authContext;
  return ctx?.isAuthenticated && ctx.registeredUser ? ctx.registeredUser.id : null;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export default async function kernelMeRoutes(fastify: FastifyInstance, options: KernelRoutesOptions = {}) {
  const opaque = options.opaque === undefined ? processKernelOpaqueServer() : options.opaque;
  const store = options.store ?? processMediaObjectStores().store;
  const effects = options.effects ?? processKernelEffects(fastify, store);
  const service = opaque
    ? new KernelVaultService({ prisma: fastify.prisma as never, opaque, effects, destroyAt: options.destroyAt, now: options.now })
    : null;

  const destroyAttempts = createKernelDestroyAttempts(fastify.redis ?? undefined);

  // Les parts chiffrées arrivent en octets bruts, 8 Mio au plus chacune.
  fastify.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: KERNEL_MAX_PART_BYTES },
    (_request, body, done) => done(null, body)
  );

  /** Enveloppe commune : compte connecté, service disponible, erreurs typées. */
  const handle = (
    run: (ctx: { userId: string; session: string | null; service: KernelVaultService; request: FastifyRequest; reply: FastifyReply }) => Promise<unknown>
  ) => async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = userIdOf(request);
    if (!userId) return sendError(reply, 401, 'Authentication required', { code: 'UNAUTHORIZED' });
    if (!service) return sendError(reply, 503, 'My Kernel is not available', { code: 'KERNEL_UNAVAILABLE' });
    reply.header('Cache-Control', 'no-store');
    try {
      return await run({ userId, session: kernelSessionOf(request), service, request, reply });
    } catch (error) {
      if (error instanceof KernelServiceError) {
        const code = error.code === 'SESSION_REQUIRED' ? 'KERNEL_SESSION_REQUIRED' : `KERNEL_${error.code}`;
        return sendError(reply, ERROR_STATUS[error.code] ?? 400, error.code, { code, details: error.details });
      }
      logger.error('kernel route failed', loggablePrismaError(error));
      return sendInternalError(reply, 'Kernel operation failed');
    }
  };

  const auth = { preValidation: [fastify.authenticate] };

  fastify.get('/kernel', auth, handle(async ({ userId, service, reply }) => sendSuccess(reply, await service.status(userId))));

  fastify.post('/kernel/setup/start', auth, handle(async ({ userId, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    return sendSuccess(reply, await service.startSetup(userId, str(body.registrationRequest)));
  }));

  fastify.post('/kernel/setup/finish', auth, handle(async ({ userId, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const categories = Array.isArray(body.categories)
      ? (body.categories as Array<Record<string, unknown>>).map((c) => ({ category: str(c?.category), wrappedKey: str(c?.wrappedKey) }))
      : [];
    return sendSuccess(reply, await service.finishSetup(userId, {
      registrationRecord: str(body.registrationRecord),
      wrappedMasterKey: str(body.wrappedMasterKey),
      categories,
      folders: Array.isArray(body.folders)
        ? (body.folders as Array<Record<string, unknown>>).map((f) => ({ folder: str(f?.folder), wrappedKey: str(f?.wrappedKey) }))
        : [],
      epoch: body.epoch,
      origin: kernelOrigin(body.origin),
    }));
  }));

  fastify.post('/kernel/unlock/start', auth, handle(async ({ userId, session, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const target = body.target ?? 'VAULT';
    if (!isKernelTarget(target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
    return sendSuccess(reply, await service.startUnlock(userId, target, str(body.startLoginRequest), session));
  }));

  fastify.post('/kernel/unlock/finish', auth, handle(async ({ userId, session, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const context = await kernelAttemptContextFrom(request);
    const result = await service.finishUnlock(userId, str(body.loginId), str(body.finishLoginRequest), context, session);
    if ('grant' in result) return sendSuccess(reply, result.grant);
    const { failure } = result;
    return sendError(reply, failure.destroyed ? 410 : 400, 'WRONG_CODE', {
      code: failure.destroyed ? 'KERNEL_VAULT_DESTROYED' : 'KERNEL_WRONG_CODE',
      details: { ...failure },
    });
  }));

  fastify.post('/kernel/unlock/abort', auth, handle(async ({ userId, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const context = await kernelAttemptContextFrom(request);
    const failure = await service.abortUnlock(userId, str(body.loginId), context);
    return sendError(reply, failure.destroyed ? 410 : 400, 'WRONG_CODE', {
      code: failure.destroyed ? 'KERNEL_VAULT_DESTROYED' : 'KERNEL_WRONG_CODE',
      details: { ...failure },
    });
  }));

  fastify.post('/kernel/lock', auth, handle(async ({ userId, session, service, reply }) => {
    await service.lock(userId, session);
    return sendSuccess(reply, { locked: true });
  }));

  fastify.post('/kernel/code/start', auth, handle(async ({ userId, session, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const target = body.target ?? 'VAULT';
    if (!isKernelTarget(target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
    return sendSuccess(reply, await service.startCodeChange(userId, session, target, str(body.registrationRequest)));
  }));

  fastify.post('/kernel/code/finish', auth, handle(async ({ userId, session, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const target = body.target ?? 'VAULT';
    if (!isKernelTarget(target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
    await service.finishCodeChange(userId, session, {
      target,
      mode: body.mode === 'OWN_CODE' ? 'OWN_CODE' : 'INHERITED',
      registrationRecord: typeof body.registrationRecord === 'string' ? body.registrationRecord : null,
      wrappedKey: str(body.wrappedKey),
      origin: kernelOrigin(body.origin),
    });
    return sendSuccess(reply, await service.status(userId));
  }));

  // ── Éléments ───────────────────────────────────────────────────────────────

  fastify.post('/kernel/folders', auth, handle(async ({ userId, session, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    return sendSuccess(reply, await service.createFolder(userId, session, { folder: str(body.folder), wrappedKey: str(body.wrappedKey) }));
  }));

  fastify.post('/kernel/items', auth, handle(async ({ userId, session, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const item = await service.createItem(userId, session, {
      clientItemId: str(body.clientItemId),
      category: str(body.category),
      encryptedManifest: str(body.encryptedManifest),
      wrappedDek: str(body.wrappedDek),
      cipherSize: Number(body.cipherSize),
      partCount: Number(body.partCount),
    });
    return sendSuccess(reply, { id: item.id, state: item.state, partCount: item.partCount, wrappedDek: item.wrappedDek });
  }));

  fastify.put('/kernel/items/:id/parts/:n', auth, handle(async ({ userId, session, service, request, reply }) => {
    const { id, n } = request.params as { id: string; n: string };
    const index = Number(n);
    const item = await service.itemForWrite(userId, session, id);
    if (!Number.isInteger(index) || index < 0 || index >= item.partCount) throw new KernelServiceError('INVALID_INPUT', { reason: 'part' });
    const body = request.body;
    if (!Buffer.isBuffer(body) || body.length === 0) throw new KernelServiceError('INVALID_INPUT', { reason: 'body' });
    // Le quota a compté la taille annoncée : une part ne peut pas en porter davantage (#21490).
    if (body.length > item.cipherSize) throw new KernelServiceError('INVALID_INPUT', { reason: 'part-size' });
    await store.write(`${item.storageKey}/${index}`, { body, size: body.length, contentType: 'application/octet-stream' });
    return sendSuccess(reply, { part: index });
  }));

  fastify.post('/kernel/items/:id/commit', auth, handle(async ({ userId, session, service, request, reply }) => {
    const { id } = request.params as { id: string };
    const item = await service.commitItem(userId, session, id, async (it) => {
      for (let i = 0; i < it.partCount; i++) if (!(await store.head(`${it.storageKey}/${i}`))) return false;
      return true;
    });
    return sendSuccess(reply, { id: item.id, state: item.state });
  }));

  fastify.get('/kernel/items', auth, handle(async ({ userId, session, service, request, reply }) => {
    const q = (request.query ?? {}) as Record<string, unknown>;
    if (!isKernelFolder(q.category)) throw new KernelServiceError('INVALID_INPUT', { reason: 'category' });
    // SSOT de la pagination (#21564) : une seule source décode une borne de page.
    const { limit } = validatePagination(undefined, typeof q.limit === 'string' ? q.limit : undefined, { defaultLimit: 50, maxLimit: 100 });
    const cursor = typeof q.cursor === 'string' && /^[a-f0-9]{24}$/.test(q.cursor) ? q.cursor : null;
    const page = await service.listItems(userId, session, q.category, cursor, limit);
    return sendSuccess(reply, page.items, { pagination: { limit, hasMore: page.hasMore, nextCursor: page.nextCursor } });
  }));

  fastify.get('/kernel/items/:id', auth, handle(async ({ userId, session, service, request, reply }) => {
    const { id } = request.params as { id: string };
    return sendSuccess(reply, await service.committedItem(userId, session, id));
  }));

  fastify.get('/kernel/items/:id/parts/:n', auth, handle(async ({ userId, session, service, request, reply }) => {
    const { id, n } = request.params as { id: string; n: string };
    const item = await service.itemOf(userId, session, id);
    const index = Number(n);
    if (item.state !== 'COMMITTED' || !Number.isInteger(index) || index < 0 || index >= item.partCount) {
      throw new KernelServiceError('INVALID_INPUT', { reason: 'part' });
    }
    const stream = await store.read(`${item.storageKey}/${index}`);
    if (!stream) return sendError(reply, 404, 'Part not found', { code: 'KERNEL_PART_NOT_FOUND' });
    reply.header('Content-Type', 'application/octet-stream');
    return reply.send(stream);
  }));

  fastify.delete('/kernel/items/:id', auth, handle(async ({ userId, session, service, request, reply }) => {
    const { id } = request.params as { id: string };
    await service.deleteItem(userId, session, id);
    return sendSuccess(reply, { deleted: true });
  }));

  // ── Journal (N13) et destruction (N14, W1) ─────────────────────────────────

  // `?interrupted=1` : le client sait montrer une ouverture interrompue autrement qu'un échec (#26124).
  fastify.get('/kernel/attempts', auth, handle(async ({ userId, session, service, request, reply }) => {
    await service.requireSession(userId, session);
    const { interrupted } = request.query as Record<string, unknown>;
    const rows = await fastify.prisma.securityEvent.findMany({
      where: { userId, eventType: { in: kernelJournalTypes({ interrupted: interrupted === '1' }) } },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { eventType: true, status: true, createdAt: true, userAgent: true, geoLocation: true, ipAddress: true },
    });
    return sendSuccess(reply, rows.map((r) => ({
      kind: r.eventType,
      success: r.status === 'SUCCESS',
      at: r.createdAt.toISOString(),
      device: r.userAgent ? r.userAgent.slice(0, 120) : null,
      location: r.geoLocation,
      ip: partialIp(r.ipAddress),
    })));
  }));

  /** Rend `true` quand le mot de passe du compte a été refusé — la réponse est alors partie, rien n'est effacé. */
  const destroyRefused = async (userId: string, request: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const account = await fastify.prisma.user.findUnique({ where: { id: userId }, select: { password: true } });
    const refusal = await kernelDestroyRefusal(destroyAttempts, { userId, account, password: str(body.password) });
    if (!refusal) return false;
    const { status, code, error, retryAfter } = refusal;
    if (refusal.attemptsExhausted) {
      await effects.recordSecurityEvent({
        userId, eventType: 'KERNEL_DESTROY_PASSWORD_BLOCKED', severity: 'HIGH', status: 'BLOCKED',
        description: `My Kernel: ${KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS} wrong account passwords while erasing`,
        metadata: { attempts: KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS }, context: await kernelAttemptContextFrom(request),
      });
    }
    if (retryAfter !== undefined) reply.header('Retry-After', String(retryAfter));
    sendError(reply, status, error, { code, ...(retryAfter === undefined ? {} : { details: { retryAfter } }) });
    return true;
  };

  /** Destruction volontaire (N14) : le mot « SUPPRIMER » côté client, le mot de passe du compte ici. */
  fastify.post('/kernel/destroy', auth, handle(async ({ userId, service, request, reply }) => {
    // Lue avant toute attente : cette demande vise le Kernel d'aujourd'hui, pas celui qu'on recréerait pendant qu'elle traîne.
    const epoch = await service.currentEpoch(userId);
    if (await destroyRefused(userId, request, reply)) return reply;
    await service.destroy(userId, 'USER_REQUEST', await kernelAttemptContextFrom(request), { epoch });
    return sendSuccess(reply, { destroyed: true });
  }));

  /**
   * Page W1 : session du compte, mot de passe, PUIS jeton du courriel. L'état du
   * lien ne se dit qu'à qui connaît le mot de passe, et un refus ne le consomme pas.
   */
  fastify.post('/kernel/destroy/confirm', auth, handle(async ({ userId, service, request, reply }) => {
    if (await destroyRefused(userId, request, reply)) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    await service.destroyWithEmailToken(userId, str(body.token), await kernelAttemptContextFrom(request));
    return sendSuccess(reply, { destroyed: true });
  }));
}
