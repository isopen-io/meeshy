/**
 * La porte socket de « TU ES OÙ ? » (#23174) : `location:ask` (demander à un ami où il est, en joignant
 * sa propre position) et `location:ask-answer` (« Oui » envoie la sienne, une fois ; « Non » rien).
 * Règles : `services/locationAsk/`. Un compte INSCRIT seulement ; le débit est borné par un limiteur
 * Redis partagé (le même plafond que la route REST) ; le journal ne porte jamais la charge.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { LocationAskAck, LocationAskAnswerAck } from '@meeshy/shared/types/location-ask';
import { SHARED_LOCATION_ERROR_CODES } from '@meeshy/shared/types/shared-location-constants';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events';
import { getCacheStore } from '../../services/CacheStore';
import { answerLocationAsk, requestLocationAsk, type LocationAskDeps } from '../../services/locationAsk/locationAsk';
import { locationAskDepsOf } from '../../services/locationAsk/locationAskDeps';
import { createCustomRateLimiter, type RateLimiter } from '../../utils/rate-limiter.js';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { ServerEmitIO } from '../serverEmit';

const logger = enhancedLogger.child({ module: 'LocationAskHandler' });

/**
 * Le seau de `POST /relations/:userId/location/ask` et `…/answer` (`relationLimiter`, `rel:location-ask:u`
 * sous la clé `user:<id>`) : la socket et la route en partagent UN, 30 gestes par minute et par compte.
 */
export const LOCATION_ASK_RATE = { max: 30, windowMs: 60_000, keyPrefix: 'rel:location-ask:u' } as const;
export const locationAskRateKey = (userId: string): string => `user:${userId}`;

type LocationAskSocket = {
  readonly id: string;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
};

export type LocationAskHandlerDeps = {
  readonly ask: LocationAskDeps;
  readonly callerOf: (socketId: string) => { readonly userId: string; readonly isAnonymous: boolean } | null;
  /** `true` dans le débit, `false` au-delà, `null` quand le limiteur ne sait pas juger (on laisse passer). */
  readonly withinRate: (userId: string) => Promise<boolean | null>;
};

const UNAVAILABLE = { success: false, error: 'Position momentanément indisponible', code: SHARED_LOCATION_ERROR_CODES.UNAVAILABLE } as const;
const NOT_ALLOWED = { success: false, error: 'Demande indisponible', code: SHARED_LOCATION_ERROR_CODES.REQUEST_FORBIDDEN } as const;
const RATE_LIMITED = { success: false, error: 'Trop de demandes', code: SHARED_LOCATION_ERROR_CODES.RATE_LIMITED } as const;

const replier = <T>(ack: unknown): ((response: T) => void) => (typeof ack === 'function' ? (ack as (r: T) => void) : () => undefined);
const failureMessage = (error: unknown): string => (error instanceof Error ? error.message : 'unknown');

export function listenLocationAsk(socket: LocationAskSocket, deps: LocationAskHandlerDeps): void {
  const registered = (): string | null => {
    const caller = deps.callerOf(socket.id);
    return caller && !caller.isAnonymous ? caller.userId : null;
  };

  socket.on(CLIENT_EVENTS.LOCATION_ASK, (data: unknown, ack?: unknown) => {
    const reply = replier<LocationAskAck>(ack);
    const userId = registered();
    if (!userId) return reply(NOT_ALLOWED);
    deps
      .withinRate(userId)
      .then((within) => (within === false ? RATE_LIMITED : requestLocationAsk(deps.ask, { askerId: userId, payload: data })))
      .then(reply, (error: unknown) => {
        logger.error('[LOCATION_ASK] Error', { error: failureMessage(error) });
        reply(UNAVAILABLE);
      });
  });

  socket.on(CLIENT_EVENTS.LOCATION_ASK_ANSWER, (data: unknown, ack?: unknown) => {
    const reply = replier<LocationAskAnswerAck>(ack);
    const userId = registered();
    if (!userId) return reply(NOT_ALLOWED);
    deps
      .withinRate(userId)
      .then((within) => (within === false ? RATE_LIMITED : answerLocationAsk(deps.ask, { answererId: userId, payload: data })))
      .then(reply, (error: unknown) => {
        logger.error('[LOCATION_ASK_ANSWER] Error', { error: failureMessage(error) });
        reply(UNAVAILABLE);
      });
  });
}

let slot: { readonly client: unknown; readonly limiter: RateLimiter } | null = null;

const withinRate = async (userId: string): Promise<boolean | null> => {
  const client = getCacheStore().getNativeClient();
  if (slot === null || slot.client !== client) slot = { client, limiter: createCustomRateLimiter({ ...LOCATION_ASK_RATE }, client ?? undefined) };
  const info = await slot.limiter.consume(locationAskRateKey(userId), 1);
  return info === null ? null : info.retryAfter === undefined;
};

export function locationAskHandlerDeps(params: {
  readonly prisma: PrismaClient;
  readonly io: ServerEmitIO;
  readonly socketToUser: ReadonlyMap<string, string>;
  readonly connectedUsers: ReadonlyMap<string, { readonly isAnonymous: boolean }>;
}): LocationAskHandlerDeps {
  return {
    ask: locationAskDepsOf(params),
    callerOf: (socketId) => {
      const userId = params.socketToUser.get(socketId);
      const user = userId ? params.connectedUsers.get(userId) : undefined;
      return userId && user ? { userId, isAnonymous: user.isAnonymous } : null;
    },
    withinRate,
  };
}
