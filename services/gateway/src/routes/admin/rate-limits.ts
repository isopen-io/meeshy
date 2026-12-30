import { isIP } from 'node:net';
/**
 * LA REMISE À ZÉRO DES LIMITES DE DÉBIT (#24173), montée sous `/api/v1/admin/rate-limits`.
 *
 * - `POST /users/:userId/reset` — les limites d'UN compte : toutes les clés qui portent son
 *   id, son e-mail, son téléphone ou son nom d'utilisateur ; celles d'une adresse IP
 *   seulement si `ip` est donnée (une clé d'adresse ne porte aucun identifiant de compte).
 * - `POST /reset` — toutes les limites de l'application, après une confirmation qui nomme le
 *   geste (`confirm: 'all'`).
 *
 * Rang d'administration (BIGBOSS, ADMIN), par les gardes PARTAGÉES — `canAccessAdmin` puis
 * `requireAdminRank()` — que le manifeste des routes lit pour classer la route. La trace
 * d'audit (`RESET_RATE_LIMITS`) PRÉCÈDE l'effacement et le journal indisponible n'efface
 * rien (503) ; le compte rendu de l'effacement y est ajouté ensuite, au mieux. Le parcours
 * des clés est celui du site unique `services/admin/rate-limit-reset.ts`.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RATE_LIMIT_RESET_ALL_CONFIRMATION, type RateLimitResetReport } from '@meeshy/shared/types/admin-rate-limits';
import { errorResponseSchema, validationErrorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { requireAdminRank, requirePermission } from '../../middleware/authorize';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import { getCacheStore } from '../../services/CacheStore';
import { resetRateLimits, type RateLimitKeyStore, type RateLimitResetScope } from '../../services/admin/rate-limit-reset';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { sendError, sendSuccess } from '../../utils/response';
import { enveloppe } from './oversight-schemas';

const logger = enhancedLogger.child({ module: 'AdminRateLimits' });

export type AdminRateLimitDeps = {
  /** Le magasin des compteurs, lu à chaque geste ; `null` quand Redis n'est pas branché. */
  readonly store: () => RateLimitKeyStore | null;
};

const USER_AGENT_MAX = 256;

const userRateLimitResetBodySchema = z
  .object({
    ip: z.string().trim().max(64).refine((value) => isIP(value) !== 0).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

const allRateLimitResetBodySchema = z
  .object({
    confirm: z.literal(RATE_LIMIT_RESET_ALL_CONFIRMATION),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

const reportSchema = {
  type: 'object',
  properties: {
    scope: { type: 'string', enum: ['user', 'all'] },
    deleted: { type: 'number' },
    families: { type: 'object', additionalProperties: { type: 'number' } },
    truncated: { type: 'boolean' },
  },
} as const;


type Violation = { readonly path: string; readonly message: string };
const violationsOf = (issues: ReadonlyArray<{ readonly path: ReadonlyArray<PropertyKey>; readonly message: string }>): Violation[] =>
  issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message }));

type AuditLogPort = {
  readonly create: (args: unknown) => Promise<{ readonly id: string }>;
  readonly update: (args: unknown) => Promise<unknown>;
};

const auditLogOf = (request: FastifyRequest): AuditLogPort =>
  (request.server as unknown as { prisma: { adminAuditLog: AuditLogPort } }).prisma.adminAuditLog;

function actorIdOf(request: FastifyRequest): string | null {
  return (request as UnifiedAuthRequest).authContext?.registeredUser?.id ?? null;
}

/** Le magasin de production : le client Redis natif du processus, ou `null`. */
export function redisRateLimitKeyStore(): RateLimitKeyStore | null {
  const redis = getCacheStore().getNativeClient();
  if (!redis) return null;
  return {
    scan: async ({ cursor, pattern, count }) => {
      const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', count);
      return { cursor: next, keys };
    },
    unlink: async (keys) => (keys.length === 0 ? 0 : redis.unlink(...keys)),
  };
}

type Gesture = {
  readonly store: RateLimitKeyStore;
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly scope: RateLimitResetScope;
  readonly audit: { readonly userId: string; readonly entity: 'User' | 'Server'; readonly entityId: string; readonly metadata: Record<string, string> };
};

async function performReset({ store, request, reply, scope, audit }: Gesture): Promise<void> {
  const actorId = actorIdOf(request);
  if (!actorId) return sendError(reply, 401, 'Authentification requise');

  let auditId: string;
  try {
    const created = await auditLogOf(request).create({
      data: {
        adminId: actorId,
        userId: audit.userId,
        action: 'RESET_RATE_LIMITS',
        entity: audit.entity,
        entityId: audit.entityId,
        metadata: JSON.stringify(audit.metadata),
        ipAddress: request.ip,
        userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'].slice(0, USER_AGENT_MAX) : undefined,
      },
    });
    auditId = created.id;
  } catch (error) {
    logger.warn('rate limit reset audit write failed', { scope: scope.kind, error });
    return sendError(reply, 503, "Le journal d'administration est indisponible : aucune limite n'a été remise à zéro", { code: 'AUDIT_UNAVAILABLE' });
  }

  const report = await resetRateLimits({ store, scope });
  const served: RateLimitResetReport = { scope: scope.kind, ...report };
  await auditLogOf(request)
    .update({ where: { id: auditId }, data: { changes: JSON.stringify(report) } })
    .catch((error: unknown) => logger.warn('rate limit reset report not journaled', { auditId, error }));
  logger.info('rate limits reset', { scope: scope.kind, adminId: actorId, deleted: report.deleted, truncated: report.truncated });
  return sendSuccess(reply, served);
}

export function buildAdminRateLimitRoutes(deps: AdminRateLimitDeps) {
  return async function adminRateLimitsPlugin(fastify: FastifyInstance): Promise<void> {
    const adminGate = [fastify.authenticate, requirePermission('canAccessAdmin'), requireAdminRank()];
    const storeUnavailable = (reply: FastifyReply) =>
      sendError(reply, 503, 'Le magasin des limites est indisponible', { code: 'RATE_LIMIT_STORE_UNAVAILABLE' });

    fastify.post(
      '/users/:userId/reset',
      {
        onRequest: adminGate,
        schema: {
          description:
            "Remet à zéro les limites de débit d'UN compte : les clés qui portent son id, son e-mail, son téléphone ou son nom d'utilisateur, et celles de `ip` si elle est donnée. Rang d'administration (BIGBOSS, ADMIN) ; journalisé avant l'effacement. #24173.",
          tags: ['admin'],
          summary: "Reset a user's rate limits (admin)",
          security: [{ bearerAuth: [] }],
          params: { type: 'object', properties: { userId: { type: 'string' } }, required: ['userId'] },
          response: {
            200: enveloppe(reportSchema),
            400: validationErrorResponseSchema,
            401: errorResponseSchema,
            403: errorResponseSchema,
            404: errorResponseSchema,
            500: errorResponseSchema,
            503: errorResponseSchema,
          },
        },
      },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { userId } = request.params as { userId: string };
        if (!OBJECT_ID.test(userId)) return sendError(reply, 400, 'Identifiant invalide', { code: 'VALIDATION_ERROR' });
        const body = userRateLimitResetBodySchema.safeParse(request.body ?? {});
        if (!body.success) return sendError(reply, 400, 'Demande invalide', { code: 'VALIDATION_ERROR', violations: violationsOf(body.error.issues) });
        const store = deps.store();
        if (!store) return storeUnavailable(reply);

        const prisma = (request.server as unknown as {
          prisma: { user: { findUnique: (args: unknown) => Promise<{ id: string; email: string | null; phoneNumber: string | null; username: string | null } | null> } };
        }).prisma;
        const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, phoneNumber: true, username: true } });
        if (!user) return sendError(reply, 404, 'Utilisateur introuvable', { code: 'USER_NOT_FOUND' });

        return performReset({
          store,
          request,
          reply,
          scope: { kind: 'user', own: user.id === actorIdOf(request), subject: { userId: user.id, email: user.email, phoneNumber: user.phoneNumber, username: user.username, ip: body.data.ip ?? null } },
          audit: {
            userId: user.id,
            entity: 'User',
            entityId: user.id,
            metadata: { scope: 'user', ...(body.data.ip ? { ip: body.data.ip } : {}), ...(body.data.reason ? { reason: body.data.reason } : {}) },
          },
        });
      },
    );

    fastify.post(
      '/reset',
      {
        onRequest: adminGate,
        schema: {
          description:
            "Remet à zéro TOUTES les limites de débit de l'application (`ratelimit:` et `@fastify/rate-limit`), après une confirmation qui nomme le geste (`confirm: 'all'`). Rang d'administration (BIGBOSS, ADMIN) ; journalisé avant l'effacement. #24173.",
          tags: ['admin'],
          summary: 'Reset every rate limit (admin)',
          security: [{ bearerAuth: [] }],
          response: {
            200: enveloppe(reportSchema),
            400: validationErrorResponseSchema,
            401: errorResponseSchema,
            403: errorResponseSchema,
            404: errorResponseSchema,
            500: errorResponseSchema,
            503: errorResponseSchema,
          },
        },
      },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const body = allRateLimitResetBodySchema.safeParse(request.body ?? {});
        if (!body.success) return sendError(reply, 400, 'La confirmation ne nomme pas le geste', { code: 'CONFIRMATION_MISMATCH', violations: violationsOf(body.error.issues) });
        const store = deps.store();
        if (!store) return storeUnavailable(reply);
        const actorId = actorIdOf(request);
        if (!actorId) return sendError(reply, 401, 'Authentification requise');
        return performReset({
          store,
          request,
          reply,
          scope: { kind: 'all' },
          audit: { userId: actorId, entity: 'Server', entityId: 'all', metadata: { scope: 'all', ...(body.data.reason ? { reason: body.data.reason } : {}) } },
        });
      },
    );
  };
}

/** Le plugin de production : le client Redis du processus. */
export async function adminRateLimitRoutes(fastify: FastifyInstance): Promise<void> {
  await buildAdminRateLimitRoutes({ store: redisRateLimitKeyStore })(fastify);
}
