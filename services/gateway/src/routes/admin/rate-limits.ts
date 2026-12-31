import { isIP } from 'node:net';
/**
 * LA REMISE À ZÉRO DES LIMITES DE DÉBIT (#24173), montée sous `/api/v1/admin/rate-limits`.
 *
 * - `POST /users/:userId/reset` — les limites d'UN compte de rang inférieur, ou du sien :
 *   les clés qui portent son id, son e-mail ou son téléphone VÉRIFIÉS (#26876 : un contact
 *   à vérifier ne désigne pas encore son titulaire) ; celles d'une adresse IP
 *   seulement si `ip` est donnée (une clé d'adresse ne porte aucun identifiant de compte).
 *   Ce qui touche à l'identité de l'acteur reste toujours.
 * - `POST /reset` — les limites de l'application, sauf les essais de mot de passe et de code,
 *   après une confirmation qui nomme le geste (`confirm: 'all'`).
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
import { UserRoleEnum } from '@meeshy/shared/types';
import { requireAdminRank, requirePermission } from '../../middleware/authorize';
import { permissionsService } from '../../services/admin/permissions.service';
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

type Account = {
  readonly id: string;
  readonly email: string | null;
  readonly emailVerifiedAt: Date | null;
  readonly phoneNumber: string | null;
  readonly phoneVerifiedAt: Date | null;
  readonly role: string;
};
type AccountPort = {
  readonly findUnique: (args: unknown) => Promise<Account | null>;
  readonly findFirst: (args: unknown) => Promise<{ readonly id: string } | null>;
};
const ACCOUNT_SELECT = { id: true, email: true, emailVerifiedAt: true, phoneNumber: true, phoneVerifiedAt: true, role: true } as const;

/** Les contacts qui désignent CE compte : vérifiés, ou encore à vérifier mais portés par aucun autre compte actif. */
async function ownContacts(users: AccountPort, { id, email, emailVerifiedAt, phoneNumber, phoneVerifiedAt }: Account) {
  const alone = async (contact: { readonly email: string } | { readonly phoneNumber: string }) =>
    (await users.findFirst({ where: { ...contact, isActive: true, id: { not: id } }, select: { id: true } })) === null;
  return {
    email: email && (emailVerifiedAt || (await alone({ email }))) ? email : null,
    phoneNumber: phoneNumber && (phoneVerifiedAt || (await alone({ phoneNumber }))) ? phoneNumber : null,
  };
}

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
            "Remet à zéro les limites de débit d'UN compte : les clés qui portent son id, son e-mail ou son téléphone (à vérifier : seulement si aucun autre compte actif ne les porte), et celles de `ip` si elle est donnée. Rang d'administration (BIGBOSS, ADMIN), au-dessus de celui du compte visé ; journalisé avant l'effacement. #24173.",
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

        const actorId = actorIdOf(request);
        const users = (request.server as unknown as { prisma: { user: AccountPort } }).prisma.user;
        const [user, actor] = await Promise.all([userId, actorId].map((id) => (id ? users.findUnique({ where: { id }, select: ACCOUNT_SELECT }) : null)));
        if (!actor) return sendError(reply, 401, 'Authentification requise');
        if (!user) return sendError(reply, 404, 'Utilisateur introuvable', { code: 'USER_NOT_FOUND' });
        if (user.id !== actor.id && !permissionsService.canManageUser(actor.role as UserRoleEnum, user.role as UserRoleEnum)) {
          return sendError(reply, 403, 'Hiérarchie insuffisante');
        }

        return performReset({
          store,
          request,
          reply,
          scope: {
            kind: 'user',
            subject: { userId: user.id, ...(await ownContacts(users, user)), ip: body.data.ip ?? null },
            actor: { userId: actor.id, email: actor.email, phoneNumber: actor.phoneNumber, ip: request.ip },
          },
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
            "Remet à zéro les limites de débit de l'application (`ratelimit:` et `@fastify/rate-limit`), sauf les essais de mot de passe et de code, après une confirmation qui nomme le geste (`confirm: 'all'`). Rang d'administration (BIGBOSS, ADMIN) ; journalisé avant l'effacement. #24173.",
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
