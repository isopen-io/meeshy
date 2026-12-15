import type { FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { getCacheStore } from '../CacheStore';
import { extractIpFromRequest, extractUserAgent, lookupGeoIp } from '../GeoIPService';
import { invalidateSession } from '../SessionService';
import { disconnectSession, type DisconnectSessionIO } from '../../socketio/disconnectSession';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { enhancedLogger } from '../../utils/logger-enhanced';
import {
  rotateSessionGeneration,
  sessionGenerationOf,
  tokenGenerationOf,
  type GenerationClaims,
  type GenerationRow,
  type RotationOutcome,
} from './session-generation';

const logger = enhancedLogger.child({ module: 'SessionReplayResponse' });

export const SESSION_TOKEN_REPLAY_REASON = 'token_replay';
export const SESSION_TOKEN_REPLAY_ALERT_TYPE = 'session_closed_token_replay';
export const SESSION_TOKEN_REPLAY_EMAIL_WINDOW_SECONDS = 60 * 60;
export const SESSION_REFRESH_COUNTRY_WINDOW_SECONDS = 24 * 60 * 60;

type ReplayStore = Pick<PrismaClient, 'securityEvent' | 'user'>;

type ReplayMailer = {
  sendSecurityAlertEmail(data: { to: string; name: string; alertType: string; details: string; language?: string }): Promise<unknown>;
};

export type ReplayResponseDeps = {
  readonly prisma: ReplayStore & Pick<PrismaClient, 'userSession'>;
  readonly emailService?: ReplayMailer | null;
  readonly io?: DisconnectSessionIO | null;
};

export type ReplayedSession = {
  readonly userId: string;
  readonly sessionId: string;
  readonly presented: number;
  readonly current: number;
};

type RequestTrace = { readonly ipAddress: string; readonly userAgent: string | null };

const traceOf = (request: FastifyRequest): RequestTrace => ({
  ipAddress: extractIpFromRequest(request),
  userAgent: extractUserAgent(request),
});

async function informHolderOfReplay(deps: ReplayResponseDeps, replay: ReplayedSession, trace: RequestTrace): Promise<void> {
  const { prisma, emailService } = deps;
  try {
    await prisma.securityEvent.create({
      data: {
        userId: replay.userId,
        eventType: 'SESSION_TOKEN_REPLAY',
        severity: 'HIGH',
        status: 'BLOCKED',
        description: 'Session fermée : un jeton d’une génération périmée a été présenté au rafraîchissement',
        metadata: { sessionId: replay.sessionId, presentedGeneration: replay.presented, currentGeneration: replay.current },
        ipAddress: trace.ipAddress,
        userAgent: trace.userAgent,
      },
    });
  } catch (error: unknown) {
    logger.error('token replay security event not recorded', { error });
  }

  try {
    if (!emailService) return;
    const claimed = await getCacheStore().setnx(
      `session-token-replay-email:${replay.userId}`,
      '1',
      SESSION_TOKEN_REPLAY_EMAIL_WINDOW_SECONDS
    );
    if (!claimed) return;
    const holder = await prisma.user.findUnique({
      where: { id: replay.userId },
      select: { email: true, username: true, firstName: true, displayName: true, ...RECIPIENT_LANG_SELECT },
    });
    if (!holder?.email) return;
    await emailService.sendSecurityAlertEmail({
      to: holder.email,
      name: holder.displayName || holder.firstName || holder.username,
      alertType: SESSION_TOKEN_REPLAY_ALERT_TYPE,
      details: '',
      language: recipientLanguage(holder, 'fr'),
    });
  } catch (error: unknown) {
    logger.error('token replay e-mail not sent', { error });
  }
}

export async function closeReplayedSession(
  deps: ReplayResponseDeps,
  replay: ReplayedSession,
  request: FastifyRequest
): Promise<void> {
  logger.warn('Rejeu d’une génération périmée : session révoquée', { ...replay });
  const closed = await invalidateSession(replay.sessionId, SESSION_TOKEN_REPLAY_REASON);
  await disconnectSession({
    io: deps.io,
    userId: replay.userId,
    sessionId: replay.sessionId,
    reason: 'admin_revoke',
    message: 'This session was closed for your security. Please sign in again.',
    onError: (error) => logger.warn('socket cut failed on token replay', { error }),
  });
  if (!closed) return;
  const trace = traceOf(request);
  void informHolderOfReplay(deps, replay, trace).catch((error: unknown) =>
    logger.error('holder not informed of token replay', { error })
  );
}

export async function rotateOrCloseReplayedSession(
  deps: ReplayResponseDeps,
  params: {
    readonly sessionId: string;
    readonly userId: string;
    readonly claims: GenerationClaims;
    readonly session: GenerationRow;
    readonly now: Date;
  },
  request: FastifyRequest
): Promise<number | null> {
  const outcome = await rotateSessionGeneration(deps.prisma, params).catch((error: unknown): RotationOutcome => {
    logger.warn('Génération de session non tournée — le jeton rendu garde la génération lue', {
      sessionId: params.sessionId,
      message: error instanceof Error ? error.message : String(error),
    });
    return {
      kind: 'reissued',
      generation: Math.max(tokenGenerationOf(params.claims), sessionGenerationOf(params.session)),
    };
  });
  if (outcome.kind === 'rotated' || outcome.kind === 'reissued') return outcome.generation;
  if (outcome.kind === 'replayed') {
    await closeReplayedSession(
      deps,
      { userId: params.userId, sessionId: params.sessionId, presented: outcome.presented, current: outcome.current },
      request
    );
  }
  return null;
}

export async function noteRefreshFromAnotherCountry(
  prisma: Pick<PrismaClient, 'securityEvent'>,
  params: { readonly userId: string; readonly sessionId: string; readonly sessionCountry?: string | null },
  request: FastifyRequest
): Promise<void> {
  const sessionCountry = params.sessionCountry?.trim().toUpperCase();
  if (!sessionCountry) return;
  const trace = traceOf(request);
  const requestCountry = (await lookupGeoIp(trace.ipAddress))?.country?.trim().toUpperCase();
  if (!requestCountry || requestCountry === sessionCountry) return;

  const claimed = await getCacheStore().setnx(
    `session-refresh-country:${params.sessionId}:${requestCountry}`,
    '1',
    SESSION_REFRESH_COUNTRY_WINDOW_SECONDS
  );
  if (!claimed) return;

  logger.warn('Rafraîchissement depuis un autre pays que celui de la session', {
    userId: params.userId,
    sessionId: params.sessionId,
    sessionCountry,
    requestCountry,
  });
  await prisma.securityEvent.create({
    data: {
      userId: params.userId,
      eventType: 'SESSION_REFRESH_COUNTRY_CHANGED',
      severity: 'MEDIUM',
      status: 'SUCCESS',
      description: 'Rafraîchissement de session depuis un autre pays que celui de son ouverture',
      metadata: { sessionId: params.sessionId, sessionCountry, requestCountry },
      ipAddress: trace.ipAddress,
      userAgent: trace.userAgent,
      geoLocation: requestCountry,
    },
  });
}
