import type { FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { getCacheStore } from '../CacheStore';
import { extractIpFromRequest, extractUserAgent, lookupGeoIp } from '../GeoIPService';
import { invalidateSession } from '../SessionService';
import { disconnectSession, type DisconnectSessionIO } from '../../socketio/disconnectSession';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { enhancedLogger } from '../../utils/logger-enhanced';
import {
  readSessionGeneration,
  rotateSessionGeneration,
  sessionGenerationOf,
  settledOutcome,
  tokenGenerationOf,
  type GenerationClaims,
  type GenerationRow,
  type RotationOutcome,
} from './session-generation';
import {
  originVerdict,
  outcomeUnderProof,
  presenterOriginOf,
  rotationOriginStamp,
  staleTokenResponse,
  type OriginVerdict,
  type PresenterOrigin,
} from './session-rotation-origin';

const logger = enhancedLogger.child({ module: 'SessionReplayResponse' });

export const SESSION_TOKEN_REPLAY_REASON = 'token_replay';
export const SESSION_TOKEN_REPLAY_ALERT_TYPE = 'session_closed_token_replay';
export const SESSION_TOKEN_REUSE_ALERT_TYPE = 'session_token_reuse_suspected';
export const SESSION_TOKEN_REPLAY_EMAIL_WINDOW_SECONDS = 60 * 60;
export const SESSION_REFRESH_COUNTRY_WINDOW_SECONDS = 24 * 60 * 60;
export const SESSION_REISSUE_LATE_MS = 2 * 60 * 1000;
export const SESSION_REISSUE_SUSPECT_WINDOW_SECONDS = 60 * 60;
export const SESSION_STALE_PRESENTED_WINDOW_SECONDS = 60 * 60;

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
  const { prisma } = deps;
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

  await mailHolder(deps, replay.userId, SESSION_TOKEN_REPLAY_ALERT_TYPE);
}

async function mailHolder(deps: ReplayResponseDeps, userId: string, alertType: string): Promise<void> {
  const { prisma, emailService } = deps;
  try {
    if (!emailService) return;
    const claimed = await getCacheStore().setnx(`session-token-replay-email:${userId}`, '1', SESSION_TOKEN_REPLAY_EMAIL_WINDOW_SECONDS);
    if (!claimed) return;
    const holder = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, username: true, firstName: true, displayName: true, ...RECIPIENT_LANG_SELECT },
    });
    if (!holder?.email) return;
    await emailService.sendSecurityAlertEmail({
      to: holder.email,
      name: holder.displayName || holder.firstName || holder.username,
      alertType,
      details: '',
      language: recipientLanguage(holder, 'fr'),
    });
  } catch (error: unknown) {
    logger.error('token replay e-mail not sent', { error, alertType });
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
    reason: 'session_expired',
    onError: (error) => logger.warn('socket cut failed on token replay', { error }),
  });
  if (!closed) return;
  const trace = traceOf(request);
  void informHolderOfReplay(deps, replay, trace).catch((error: unknown) =>
    logger.error('holder not informed of token replay', { error })
  );
}

export type GenerationRefusal = 'revoked' | 'superseded' | 'gone';

export type RefreshGeneration =
  | { readonly kind: 'issue'; readonly generation: number }
  | { readonly kind: 'refuse'; readonly refusal: GenerationRefusal };

export type RefreshGenerationParams = {
  readonly sessionId: string;
  readonly userId: string;
  readonly claims: GenerationClaims;
  readonly session: GenerationRow;
  readonly now: Date;
  readonly presentedSessionToken?: string | null;
  readonly sessionTokenHash?: string | null;
  readonly platform?: string | null;
};

const presenterOf = (params: RefreshGenerationParams, trace: RequestTrace): PresenterOrigin =>
  presenterOriginOf({
    presentedSessionToken: params.presentedSessionToken,
    sessionTokenHash: params.sessionTokenHash,
    platform: params.platform,
    trace,
  });

async function noteSuspectReissue(
  deps: ReplayResponseDeps,
  params: RefreshGenerationParams,
  reissue: { readonly generation: number; readonly cause: 'previous' | 'unversioned'; readonly row: GenerationRow },
  trace: RequestTrace
): Promise<void> {
  const rotatedAt = reissue.row.tokenGenerationRotatedAt;
  const sinceRotationMs = rotatedAt instanceof Date ? params.now.getTime() - rotatedAt.getTime() : null;
  const sameOrigin = originVerdict(reissue.row.tokenGenerationRotatedBy, presenterOf(params, trace)) === 'same';
  const late = sinceRotationMs !== null && sinceRotationMs > SESSION_REISSUE_LATE_MS;
  if (reissue.cause === 'previous' && sameOrigin && !late) return;
  if (reissue.cause === 'unversioned' && reissue.generation === 0) return;

  const claimed = await getCacheStore().setnx(
    `session-reissue-suspect:${params.sessionId}:${reissue.generation}:${reissue.cause}`,
    '1',
    SESSION_REISSUE_SUSPECT_WINDOW_SECONDS
  );
  if (!claimed) return;

  logger.warn('Génération courante réémise hors du motif d’une réponse perdue', {
    userId: params.userId,
    sessionId: params.sessionId,
    generation: reissue.generation,
    cause: reissue.cause,
    sameOrigin,
    sinceRotationMs,
  });
  await deps.prisma.securityEvent.create({
    data: {
      userId: params.userId,
      eventType: 'SESSION_TOKEN_REISSUE_SUSPECT',
      severity: 'MEDIUM',
      status: 'SUCCESS',
      description:
        reissue.cause === 'unversioned'
          ? 'Jeton sans génération, émis après la dernière rotation, réémis à la génération courante'
          : 'Jeton de la génération courante réémis à un porteur de la précédente, depuis une autre origine ou tardivement',
      metadata: { sessionId: params.sessionId, generation: reissue.generation, cause: reissue.cause, sameOrigin, sinceRotationMs },
      ipAddress: trace.ipAddress,
      userAgent: trace.userAgent,
    },
  });
}

const SEVERITY_ABOVE = { LOW: 'MEDIUM', MEDIUM: 'HIGH' } as const;

async function noteStalePresented(
  deps: ReplayResponseDeps,
  params: RefreshGenerationParams,
  stale: { readonly verdict: OriginVerdict; readonly unversioned: boolean; readonly current: number; readonly proven: boolean },
  trace: RequestTrace
): Promise<void> {
  const cache = getCacheStore();
  const key = `session-stale-presented:${params.sessionId}`;
  const first = await cache.setnx(`${key}:first`, '1', SESSION_STALE_PRESENTED_WINDOW_SECONDS);
  const repeated = !first && (await cache.setnx(`${key}:repeat`, '1', SESSION_STALE_PRESENTED_WINDOW_SECONDS));
  if (!first && !repeated) return;

  const base = stale.verdict === 'same' && !stale.proven ? 'LOW' : 'MEDIUM';
  await deps.prisma.securityEvent.create({
    data: {
      userId: params.userId,
      eventType: 'SESSION_TOKEN_STALE_PRESENTED',
      severity: repeated ? SEVERITY_ABOVE[base] : base,
      status: 'BLOCKED',
      description: 'Jeton d’une génération dépassée présenté au rafraîchissement : refusé sans fermer la session',
      metadata: {
        sessionId: params.sessionId,
        currentGeneration: stale.current,
        origin: stale.verdict,
        unversioned: stale.unversioned,
        proven: stale.proven,
        repeated,
      },
      ipAddress: trace.ipAddress,
      userAgent: trace.userAgent,
    },
  });
  if (repeated && stale.proven && stale.verdict === 'same') await mailHolder(deps, params.userId, SESSION_TOKEN_REUSE_ALERT_TYPE);
}

async function refuseStaleToken(
  deps: ReplayResponseDeps,
  params: RefreshGenerationParams,
  stale: { readonly presented: number; readonly current: number; readonly row: GenerationRow; readonly unversioned: boolean },
  request: FastifyRequest
): Promise<RefreshGeneration> {
  const trace = traceOf(request);
  const presenter = presenterOf(params, trace);
  const verdict = originVerdict(stale.row.tokenGenerationRotatedBy, presenter);
  const replay = { userId: params.userId, sessionId: params.sessionId, presented: stale.presented, current: stale.current };

  if (staleTokenResponse({ verdict, unversioned: stale.unversioned, now: params.now }) === 'revoke') {
    await closeReplayedSession(deps, replay, request);
    return { kind: 'refuse', refusal: 'revoked' };
  }
  logger.warn('Génération dépassée présentée sans preuve d’une autre origine : refusée sans révoquer', {
    ...replay,
    origin: verdict,
    unversioned: stale.unversioned,
  });
  void noteStalePresented(
    deps,
    params,
    { verdict, unversioned: stale.unversioned, current: stale.current, proven: presenter.holder },
    trace
  ).catch(
    (error: unknown) => logger.warn('stale token presentation not recorded', { error })
  );
  return { kind: 'refuse', refusal: 'superseded' };
}

const underProof = (params: RefreshGenerationParams, outcome: RotationOutcome, request: FastifyRequest): RotationOutcome =>
  outcomeUnderProof(outcome, presenterOf(params, traceOf(request)), tokenGenerationOf(params.claims));

async function settle(
  deps: ReplayResponseDeps,
  params: RefreshGenerationParams,
  settled: RotationOutcome,
  request: FastifyRequest
): Promise<RefreshGeneration> {
  const outcome = underProof(params, settled, request);
  if (outcome.kind === 'rotated') return { kind: 'issue', generation: outcome.generation };
  if (outcome.kind === 'gone') return { kind: 'refuse', refusal: 'gone' };
  if (outcome.kind === 'reissued') {
    void noteSuspectReissue(deps, params, outcome, traceOf(request)).catch((error: unknown) =>
      logger.warn('suspect reissue not recorded', { error })
    );
    return { kind: 'issue', generation: outcome.generation };
  }
  return refuseStaleToken(
    deps,
    params,
    outcome.kind === 'replayed'
      ? { presented: outcome.presented, current: outcome.current, row: outcome.row, unversioned: false }
      : { presented: 0, current: outcome.current, row: outcome.row, unversioned: true },
    request
  );
}

export async function refusalOfUnrotatableToken(
  deps: ReplayResponseDeps,
  params: RefreshGenerationParams,
  request: FastifyRequest
): Promise<GenerationRefusal | null> {
  const read = settledOutcome(params.claims, params.session, params.now);
  if (!read) return null;
  const outcome = underProof(params, read, request);
  if (outcome.kind === 'reissued') return null;
  const settled = await settle(deps, params, outcome, request);
  return settled.kind === 'refuse' ? settled.refusal : null;
}

async function outcomeAfterFailedRotation(deps: ReplayResponseDeps, params: RefreshGenerationParams): Promise<RotationOutcome> {
  const fresh = await readSessionGeneration(deps.prisma, params.sessionId, params.userId).catch((error: unknown) => {
    logger.warn('Génération de session non relue — le jeton rendu garde la génération lue', {
      sessionId: params.sessionId,
      message: error instanceof Error ? error.message : String(error),
    });
    return params.session;
  });
  if (!fresh) return { kind: 'gone' };
  return settledOutcome(params.claims, fresh, params.now) ?? { kind: 'rotated', generation: sessionGenerationOf(fresh) };
}

export async function settleRefreshGeneration(
  deps: ReplayResponseDeps,
  params: RefreshGenerationParams,
  request: FastifyRequest
): Promise<RefreshGeneration> {
  const { sessionId, userId, claims, session, now } = params;
  const rotatedBy = rotationOriginStamp(presenterOf(params, traceOf(request)));
  const outcome = await rotateSessionGeneration(deps.prisma, { sessionId, userId, claims, session, now, rotatedBy }).catch(
    (error: unknown) => {
      logger.warn('Génération de session non tournée — relue avant d’émettre', {
        sessionId,
        message: error instanceof Error ? error.message : String(error),
      });
      return outcomeAfterFailedRotation(deps, params);
    }
  );
  return settle(deps, params, outcome, request);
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
