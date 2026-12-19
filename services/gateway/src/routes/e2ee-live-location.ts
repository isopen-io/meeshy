/**
 * LES ROUTES DU CANAL DES POINTS DE POSITION CHIFFRÉS (#24660) :
 *
 * - `POST /api/v1/e2ee/conversations/:conversationId/live-location/points` —
 *   le secours REST de `e2ee:send-live-location-point` : même juge
 *   (`E2EELiveLocationRelay`), même charge (un corps Sender Keys et la liste
 *   exacte de ses appareils), même cadence. Rien n'est rangé.
 * - `GET /api/v1/e2ee/relay-features` — ce que ce relais sait faire. Le client
 *   le lit AVANT d'offrir le partage en direct dans une conversation chiffrée :
 *   une passerelle antérieure rend 404, et le partage reste masqué.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { containsPrivateKeyField, E2EE_ERROR_CODES } from '@meeshy/shared/types/e2ee-directory';
import { E2EE_RELAY_FEATURES, e2eeLiveLocationPointRequestSchema } from '@meeshy/shared/types/e2ee-live-location-relay';
import { createE2EELiveLocationRelay, type E2EELiveLocationRelay } from '../services/e2ee/E2EELiveLocationRelay';
import { E2eeRelayRefusedError } from '../services/e2ee/e2ee-relay-errors';
import { createUnifiedAuthMiddleware, type UnifiedAuthRequest } from '../middleware/auth';
import { AUTH_ERROR_CODES } from '../utils/auth-error-codes';
import { enhancedLogger } from '../utils/logger-enhanced';
import { sendBadRequest, sendError, sendInternalError, sendSuccess, sendUnauthorized } from '../utils/response.js';

const logger = enhancedLogger.child({ module: 'E2EELiveLocationRoutes' });

const conversationIdParam = z.string().regex(/^[a-f0-9]{24}$/);

/** La cadence de la socket (`E2EE_LIVE_LOCATION_POINT_SOCKET_RATE_LIMIT`) : 120 points par minute et par compte, à part des signaux. */
export const liveLocationPointRateLimit = {
  max: 120,
  timeWindow: '1 minute',
  hook: 'preHandler' as const,
  skipOnError: false,
  keyGenerator: (request: FastifyRequest): string =>
    `e2ee:live-location-points:${(request as UnifiedAuthRequest).authContext?.userId ?? `ip:${request.ip}`}`,
  errorResponseBuilder: () => ({ success: false, error: 'Trop de points de position. Patientez avant de réessayer.', statusCode: 429 }),
};

export type E2EELiveLocationRouteDeps = {
  readonly auth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  readonly points: E2EELiveLocationRelay;
};

const invalid = (reply: FastifyReply) =>
  sendBadRequest(reply, 'Point de position chiffré invalide', { code: E2EE_ERROR_CODES.ENVELOPES_INVALID });

function sendRefusal(reply: FastifyReply, error: unknown): void {
  if (error instanceof E2eeRelayRefusedError) {
    return sendError(reply, error.status, error.message, {
      code: error.code,
      ...(error.mismatch ? { details: { ...error.mismatch } } : {}),
    });
  }
  logger.error('e2ee live location point relay failed', { error });
  return sendInternalError(reply, 'Erreur interne du relais chiffré');
}

export function registerE2EELiveLocationRoutes(fastify: FastifyInstance, deps: E2EELiveLocationRouteDeps): void {
  fastify.get('/e2ee/relay-features', { preValidation: [deps.auth] }, async (_request, reply) => sendSuccess(reply, E2EE_RELAY_FEATURES));

  fastify.post(
    '/e2ee/conversations/:conversationId/live-location/points',
    { preValidation: [deps.auth], config: { rateLimit: liveLocationPointRateLimit } },
    async (request, reply) => {
      const context = (request as UnifiedAuthRequest).authContext;
      if (!context?.isAuthenticated || context.isAnonymous || !context.userId || !context.sessionId) {
        return sendUnauthorized(reply, 'Un compte inscrit et une session d’appareil sont requis', { code: AUTH_ERROR_CODES.SESSION_INVALID });
      }
      const conversationId = conversationIdParam.safeParse((request.params as { conversationId?: string }).conversationId);
      if (!conversationId.success || containsPrivateKeyField(request.body)) return invalid(reply);
      const body = e2eeLiveLocationPointRequestSchema.safeParse(request.body);
      if (!body.success) return invalid(reply);
      try {
        const relayed = await deps.points.relay({
          conversationId: conversationId.data,
          senderUserId: context.userId,
          sessionId: context.sessionId,
          request: body.data,
        });
        return sendSuccess(reply, relayed);
      } catch (error) {
        return sendRefusal(reply, error);
      }
    },
  );
}

export default async function e2eeLiveLocationRoutes(fastify: FastifyInstance): Promise<void> {
  const prisma = fastify.prisma;
  registerE2EELiveLocationRoutes(fastify, {
    auth: createUnifiedAuthMiddleware(prisma, { requireAuth: true, allowAnonymous: false }),
    points: createE2EELiveLocationRelay({ prisma }),
  });
}
