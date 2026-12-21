/**
 * `e2ee:send-live-location-point` (#24660) — le transport socket nominal d'un
 * point de position en direct chiffré par Sender Keys. Même juge
 * (`E2EELiveLocationRelay`) que la route de secours
 * `POST /e2ee/conversations/:id/live-location/points` : un compte inscrit, la
 * session (`sid` vérifié du JWT) de l'appareil émetteur, un corps opaque et la
 * liste exacte de ses appareils. L'accusé rend `{ recipients }`, ou le refus et,
 * pour Sesame, l'écart à plat.
 */
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events';
import { containsPrivateKeyField, E2EE_ERROR_CODES } from '@meeshy/shared/types/e2ee-directory';
import {
  e2eeLiveLocationPointSocketPayloadSchema,
  type E2EELiveLocationPointAck,
} from '@meeshy/shared/types/e2ee-live-location-relay';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { E2eeRelayRefusedError } from '../../services/e2ee/e2ee-relay-errors';
import { createE2EELiveLocationRelay, type E2EELiveLocationRelay } from '../../services/e2ee/E2EELiveLocationRelay';
import { getSocketRateLimiter } from '../../utils/socket-rate-limiter';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { SOCKET_SESSION_ID } from '../disconnectSession';

const logger = enhancedLogger.child({ module: 'E2EELiveLocationPointHandler' });

export type LiveLocationPointCaller = { readonly userId: string; readonly isAnonymous: boolean } | null;

/**
 * Le seau des points, à part de celui des signaux (240/min) : 120 par minute et
 * par compte, soit deux points par seconde quand on partage dans plusieurs
 * conversations. Un partage ne vide jamais le seau des réactions et des accusés.
 * La route de secours a la même cadence.
 */
export const E2EE_LIVE_LOCATION_POINT_SOCKET_RATE_LIMIT = {
  maxRequests: 120,
  windowMs: 60_000,
  keyPrefix: 'socket:e2ee:live-location-point',
} as const;

export type E2EELiveLocationPointHandlerDeps = {
  readonly points: E2EELiveLocationRelay;
  readonly callerOf: (socketId: string) => LiveLocationPointCaller;
  readonly withinRate?: (userId: string) => Promise<boolean>;
};

type PointSocket = {
  readonly id: string;
  readonly data?: unknown;
  on(
    event: typeof CLIENT_EVENTS.E2EE_SEND_LIVE_LOCATION_POINT,
    listener: (data: unknown, ack?: (response: E2EELiveLocationPointAck) => void) => void,
  ): unknown;
};

const refused = (error: string, code: string): E2EELiveLocationPointAck => ({ success: false, error, code });

const sessionOf = (socket: PointSocket): string | null => {
  const sessionId = (socket.data as Record<string, unknown> | undefined)?.[SOCKET_SESSION_ID];
  return typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : null;
};

export async function handleE2EELiveLocationPoint(
  socket: PointSocket,
  data: unknown,
  deps: E2EELiveLocationPointHandlerDeps,
): Promise<E2EELiveLocationPointAck> {
  const caller = deps.callerOf(socket.id);
  if (!caller || caller.isAnonymous) return refused('Un compte inscrit est requis', E2EE_ERROR_CODES.DEVICE_NOT_BOUND);
  if (deps.withinRate && !(await deps.withinRate(caller.userId))) {
    return refused('Trop de points de position. Patientez avant de réessayer.', 'RATE_LIMIT_EXCEEDED');
  }
  if (containsPrivateKeyField(data)) return refused('Le serveur ne reçoit jamais de clé privée', E2EE_ERROR_CODES.ENVELOPES_INVALID);
  const payload = e2eeLiveLocationPointSocketPayloadSchema.safeParse(data);
  if (!payload.success) return refused('Point de position chiffré invalide', E2EE_ERROR_CODES.ENVELOPES_INVALID);
  const { conversationId, ...request } = payload.data;
  try {
    const relayed = await deps.points.relay({ conversationId, senderUserId: caller.userId, sessionId: sessionOf(socket), request });
    return { success: true, data: relayed };
  } catch (error) {
    if (error instanceof E2eeRelayRefusedError) return { ...refused(error.message, error.code), ...(error.mismatch ?? {}) };
    logger.error('e2ee live location point relay failed', { error });
    return refused('Erreur interne du relais chiffré', 'INTERNAL_ERROR');
  }
}

export function listenE2EELiveLocationPoints(socket: PointSocket, deps: E2EELiveLocationPointHandlerDeps): void {
  socket.on(CLIENT_EVENTS.E2EE_SEND_LIVE_LOCATION_POINT, (data, ack) => {
    handleE2EELiveLocationPoint(socket, data, deps)
      .then((response) => ack?.(response))
      .catch((error: unknown) => {
        logger.error('[E2EE_SEND_LIVE_LOCATION_POINT] Error:', error);
        ack?.(refused('Erreur interne du relais chiffré', 'INTERNAL_ERROR'));
      });
  });
}

/** Les dépendances de production : le relais, l'appelant résolu par la socket, le seau des points. */
export function e2eeLiveLocationPointHandlerDeps(params: {
  readonly prisma: PrismaClient;
  readonly socketToUser: ReadonlyMap<string, string>;
  readonly connectedUsers: ReadonlyMap<string, { readonly isAnonymous: boolean }>;
}): E2EELiveLocationPointHandlerDeps {
  return {
    points: createE2EELiveLocationRelay({ prisma: params.prisma }),
    callerOf: (socketId) => {
      const userId = params.socketToUser.get(socketId);
      const user = userId ? params.connectedUsers.get(userId) : undefined;
      return userId && user ? { userId, isAnonymous: user.isAnonymous } : null;
    },
    withinRate: (userId) => getSocketRateLimiter().checkLimit(userId, E2EE_LIVE_LOCATION_POINT_SOCKET_RATE_LIMIT),
  };
}
