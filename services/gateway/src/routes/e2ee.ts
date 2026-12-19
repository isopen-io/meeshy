/**
 * Routes de l'ANNUAIRE E2EE PAR APPAREIL et du RELAIS D'ENVELOPPES (#3706).
 * Spécification `docs/superpowers/specs/2026-10-23-e2ee-libsignal-ios-macos.md`
 * § 3.3 et § 4.3 ; décision passerelle du 2026-10-23.
 *
 * Préfixe `/api/v1/e2ee/`. Les routes `/signal/*` restent servies, inchangées,
 * aux clients publiés (#9223) ; aucun nouveau client ne les lit.
 *
 * Chaque appel exige un compte inscrit ET la session (`sid`) qui identifie
 * l'appareil : la publication des clés, la lecture des enveloppes et leur
 * accusé ne se font qu'au nom de l'appareil lié à cette session.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  containsPrivateKeyField,
  E2EE_ERROR_CODES,
  e2eeDeviceIdSchema,
  e2eeEnrollDeviceRequestSchema,
  e2eePublishKeysRequestSchema,
  e2eeRegistrationIdSchema,
} from '@meeshy/shared/types/e2ee-directory';
import { createUnifiedAuthMiddleware, type UnifiedAuthRequest } from '../middleware/auth';
import { sendBadRequest, sendError, sendForbidden, sendInternalError, sendSuccess, sendUnauthorized } from '../utils/response.js';
import { enhancedLogger } from '../utils/logger-enhanced';
import { AUTH_ERROR_CODES } from '../utils/auth-error-codes';
import { createE2EEDirectory, E2EEDirectoryError, type E2EEDirectory } from '../services/e2ee/E2EEDirectory';
import { createE2EEEnvelopeRelay, type E2EEEnvelopeRelay } from '../services/e2ee/E2EEEnvelopeRelay';
import { E2eeRelayRefusedError } from '../services/e2ee/e2ee-relay-errors';
import { libsignalSignatureVerifier, loadLibsignal } from '../services/e2ee/signature-verifier';
import { mayReadKeysOf } from '../services/e2ee/key-access';
import { createKeyReservationBudget, type KeyReservationBudget } from '../services/e2ee/key-reservation-budget';
import { joinSessionSocketsToDeviceRoom } from '../services/e2ee/device-room';
import { currentE2EEIO } from '../services/e2ee/envelope-delivery';
import { invalidateSession } from '../services/SessionService';
import { disconnectSession } from '../socketio/disconnectSession';
import { createRetiredDeviceSessionCloser } from '../services/e2ee/retired-device-session';
import { deviceTrustRuntime } from '../services/e2ee/device-trust-runtime';
import type { OwnDeviceAnnouncements } from '../services/e2ee/own-device-announcements';
import { closeBlockedUntil, sendDeviceTooRecent } from '../services/auth/device-seniority-gate';

const logger = enhancedLogger.child({ module: 'E2EERoutes' });

const objectIdParam = z.string().regex(/^[a-f0-9]{24}$/);
const deviceIdParam = z.coerce.number().pipe(e2eeDeviceIdSchema);
const deviceIdsQuery = z
  .string()
  .max(512)
  .transform((raw) => raw.split(',').map((part) => Number(part.trim())))
  .pipe(z.array(e2eeDeviceIdSchema).max(127));
const envelopeListQuery = z.object({ after: objectIdParam.optional(), limit: z.coerce.number().int().min(1).max(200).optional() });
const retireQuery = z.object({ registrationId: z.coerce.number().pipe(e2eeRegistrationIdSchema).optional() });
const ackBody = z.object({ ids: z.array(objectIdParam).min(1).max(200) });

/** Lecture de bundles : 30 par minute et par couple (demandeur, cible). */
const bundleRateLimit = {
  max: 30,
  timeWindow: '1 minute',
  hook: 'preHandler' as const,
  skipOnError: false,
  keyGenerator: (request: FastifyRequest) => {
    const requester = (request as UnifiedAuthRequest).authContext?.userId ?? `ip:${request.ip}`;
    return `e2ee:keys:${requester}:${(request.params as { userId?: string }).userId ?? '-'}`;
  },
  errorResponseBuilder: () => ({ success: false, error: 'Trop de demandes de clés. Patientez avant de réessayer.', statusCode: 429 }),
};

/** Écritures de l'annuaire : 10 par minute et par compte (un appareil publie rarement). */
const directoryWriteRateLimit = {
  max: 10,
  timeWindow: '1 minute',
  hook: 'preHandler' as const,
  skipOnError: false,
  keyGenerator: (request: FastifyRequest) => `e2ee:write:${(request as UnifiedAuthRequest).authContext?.userId ?? `ip:${request.ip}`}`,
  errorResponseBuilder: () => ({ success: false, error: 'Trop de publications de clés. Patientez avant de réessayer.', statusCode: 429 }),
};

type Caller = { readonly userId: string; readonly sessionId: string };

export type E2EERouteDeps = {
  readonly auth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  readonly directory: E2EEDirectory;
  readonly relay: E2EEEnvelopeRelay;
  readonly mayReadKeysOf: (requesterUserId: string, targetUserId: string) => Promise<boolean>;
  /**
   * Les budgets de réservation de bundles, par demandeur et par cible (GW-01, #18906).
   * Absent : un budget en mémoire, propre à cet enregistrement — jamais aucun budget.
   */
  readonly keyBudget?: KeyReservationBudget;
  /**
   * Retirer un appareil depuis une AUTRE session ferme aussi la sienne, par défaut (#13013) :
   * sans quoi un appareil volé, toujours connecté, se réenrôle aussitôt sous une
   * identité neuve et reçoit de nouveau les messages chiffrés. Rend `true`
   * seulement si la session n'est plus valide après l'appel.
   */
  readonly closeSession: (session: { readonly userId: string; readonly sessionId: string }) => Promise<boolean>;
  /**
   * #21181 — avant de fermer la session d'un AUTRE appareil : `null` si l'appelant
   * le peut, sinon la date où il le pourra (règle des 72 h). Rien n'est fermé ni
   * révoqué quand la porte refuse.
   */
  readonly closeBlockedUntil: (params: { readonly userId: string; readonly callerSessionId: string; readonly targetSessionId: string }) => Promise<Date | null>;
  /**
   * Après un enrôlement : les sockets déjà ouvertes de la session rejoignent la room de
   * l'appareil, et une génération neuve (`created`) ou de retour (`returning`) s'annonce à
   * mes autres appareils (#19156).
   */
  readonly onEnrolled?: (
    enrolled: Caller & { readonly deviceId: number; readonly registrationId: number; readonly created: boolean; readonly returning: boolean },
  ) => Promise<void>;
};

class DeviceTooRecentRefusal extends Error {
  constructor(readonly availableAt: Date) {
    super('device too recent to close an older session');
  }
}

function callerOf(request: FastifyRequest): Caller | null {
  const context = (request as UnifiedAuthRequest).authContext;
  if (!context?.isAuthenticated || context.isAnonymous || !context.userId || !context.sessionId) return null;
  return { userId: context.userId, sessionId: context.sessionId };
}

function sendRefusal(reply: FastifyReply, error: unknown): void {
  if (error instanceof E2EEDirectoryError || error instanceof E2eeRelayRefusedError) {
    return sendError(reply, error.status, error.message, { code: error.code });
  }
  // #24814 — la cause en SECONDE position. Enveloppée dans le contexte
  // (`{ error }`), elle n'était pas dépouillée : la signature de
  // l'enhancedLogger attend la cause là, et `error instanceof Error` est faux
  // pour l'enveloppe. Toute panne interne de l'annuaire chiffré était donc
  // SANS TRACE — le client reçoit un libellé fixe, c'est voulu ; que
  // l'exploitation ne reçoive rien ne l'était pas.
  logger.error('e2ee route failed', error);
  return sendInternalError(reply, 'Erreur interne de l’annuaire chiffré');
}

type Handler = (request: FastifyRequest, reply: FastifyReply, caller: Caller) => Promise<void>;

const guarded = (handler: Handler) => async (request: FastifyRequest, reply: FastifyReply) => {
  const caller = callerOf(request);
  // Le middleware a déjà refusé tout appelant sans compte : il ne reste ici qu'un jeton sans session nommée (`sid`).
  if (!caller) return sendUnauthorized(reply, 'Un compte inscrit et une session d’appareil sont requis', { code: AUTH_ERROR_CODES.SESSION_INVALID });
  try {
    return await handler(request, reply, caller);
  } catch (error) {
    return sendRefusal(reply, error);
  }
};

const parsedOr400 = <T>(reply: FastifyReply, result: z.ZodSafeParseResult<T>): T | null => {
  if (result.success) return result.data;
  sendBadRequest(reply, 'Requête E2EE invalide', { code: E2EE_ERROR_CODES.ENVELOPES_INVALID });
  return null;
};

const withoutPrivateKeys = (reply: FastifyReply, body: unknown): boolean => {
  if (!containsPrivateKeyField(body)) return true;
  sendBadRequest(reply, 'Le serveur ne reçoit jamais de clé privée', { code: E2EE_ERROR_CODES.ENVELOPES_INVALID });
  return false;
};

/**
 * Ce qui suit un enrôlement, en production : les sockets déjà ouvertes de la session
 * rejoignent la room de la génération, puis une génération NEUVE ou DE RETOUR s'annonce à mes
 * autres appareils (#19156) — par la passerelle, sans attendre que le nouvel appareil se
 * présente (GW-04). Un réenrôlement d'un appareil déjà actif ne s'annonce pas.
 */
export const enrolmentHook = (params: {
  readonly io: () => Parameters<typeof joinSessionSocketsToDeviceRoom>[0];
  readonly announcements: Pick<OwnDeviceAnnouncements, 'enrolled'>;
}): NonNullable<E2EERouteDeps['onEnrolled']> => async (enrolled) => {
  // La jonction de room est un confort de livraison ; l'annonce est une alerte de sécurité :
  // une panne de l'adaptateur ne la retient pas.
  await joinSessionSocketsToDeviceRoom(params.io(), enrolled).catch((error: unknown) => logger.warn('e2ee device room not joined at enrolment', { error }));
  if (!enrolled.created && !enrolled.returning) return;
  const { userId, deviceId, registrationId, returning } = enrolled;
  await params.announcements.enrolled({ userId, deviceId, registrationId, returning });
};

function registerDeviceRoutes(fastify: FastifyInstance, deps: E2EERouteDeps): void {
  const preValidation = [deps.auth];
  const writes = { preValidation, config: { rateLimit: directoryWriteRateLimit } };

  fastify.post('/e2ee/devices', writes, guarded(async (request, reply, caller) => {
    if (!withoutPrivateKeys(reply, request.body)) return;
    const body = parsedOr400(reply, e2eeEnrollDeviceRequestSchema.safeParse(request.body));
    if (!body) return;
    const enrolled = await deps.directory.enrollDevice({ ...caller, request: body });
    await deps
      .onEnrolled?.({ ...caller, deviceId: enrolled.deviceId, registrationId: body.registrationId, created: enrolled.created, returning: enrolled.returning })
      .catch((error: unknown) => logger.warn('e2ee device room not joined or not announced after enrolment', { error }));
    return sendSuccess(reply, { deviceId: enrolled.deviceId, created: enrolled.created }, { statusCode: enrolled.created ? 201 : 200 });
  }));

  fastify.get('/e2ee/devices', { preValidation }, guarded(async (_request, reply, caller) =>
    sendSuccess(reply, { devices: await deps.directory.ownDevices(caller) }),
  ));

  fastify.put('/e2ee/devices/:deviceId/keys', writes, guarded(async (request, reply, caller) => {
    if (!withoutPrivateKeys(reply, request.body)) return;
    const deviceId = parsedOr400(reply, deviceIdParam.safeParse((request.params as { deviceId?: string }).deviceId));
    const body = deviceId === null ? null : parsedOr400(reply, e2eePublishKeysRequestSchema.safeParse(request.body));
    if (deviceId === null || !body) return;
    return sendSuccess(reply, await deps.directory.publishKeys({ ...caller, deviceId, request: body }));
  }));

  fastify.delete('/e2ee/devices/:deviceId', writes, guarded(async (request, reply, caller) => {
    const deviceId = parsedOr400(reply, deviceIdParam.safeParse((request.params as { deviceId?: string }).deviceId));
    const query = deviceId === null ? null : parsedOr400(reply, retireQuery.safeParse(request.query ?? {}));
    if (deviceId === null || !query) return;
    const close = async (sessionId: string): Promise<boolean> => {
      const until = await deps.closeBlockedUntil({ userId: caller.userId, callerSessionId: caller.sessionId, targetSessionId: sessionId });
      if (until) throw new DeviceTooRecentRefusal(until);
      return deps.closeSession({ userId: caller.userId, sessionId });
    };
    try {
      const { signedOut } = await deps.directory.retireDevice({
        userId: caller.userId,
        deviceId,
        expectedRegistrationId: query.registrationId,
        signOut: { callerSessionId: caller.sessionId, close },
      });
      return sendSuccess(reply, { deviceId, retired: true, signedOut });
    } catch (error) {
      if (error instanceof DeviceTooRecentRefusal) return sendDeviceTooRecent(reply, 'revoke_others', error.availableAt);
      throw error;
    }
  }));

  fastify.get('/e2ee/devices/self/prekey-count', { preValidation }, guarded(async (_request, reply, caller) =>
    sendSuccess(reply, await deps.directory.prekeyStock(caller)),
  ));
}

function registerKeyRoutes(fastify: FastifyInstance, deps: E2EERouteDeps): void {
  const options = { preValidation: [deps.auth], config: { rateLimit: bundleRateLimit } };
  const keyBudget = deps.keyBudget ?? createKeyReservationBudget();

  const authorizedTarget = async (request: FastifyRequest, reply: FastifyReply, caller: Caller): Promise<string | null> => {
    const target = parsedOr400(reply, objectIdParam.safeParse((request.params as { userId?: string }).userId));
    if (!target) return null;
    if (await deps.mayReadKeysOf(caller.userId, target)) return target;
    logger.warn('SECURITY: unauthorized e2ee key request', { requesterUserId: caller.userId, targetUserId: target });
    sendForbidden(reply, 'Vous ne pouvez pas lire les clés de cet utilisateur', { code: E2EE_ERROR_CODES.KEYS_FORBIDDEN });
    return null;
  };

  fastify.get('/e2ee/keys/:userId', options, guarded(async (request, reply, caller) => {
    const target = await authorizedTarget(request, reply, caller);
    if (!target) return;
    const raw = (request.query as { deviceIds?: string }).deviceIds;
    const deviceIds = raw === undefined ? undefined : parsedOr400(reply, deviceIdsQuery.safeParse(raw));
    if (deviceIds === null) return;
    // GW-01 (#18906) — le demandeur patiente au-delà de son budget ; au-delà de celui
    // de la cible, le bundle est de dernier recours, et la cible reste joignable.
    const budget = await keyBudget.spend({ requesterUserId: caller.userId, targetUserId: target });
    if (!budget.requesterAllowed) {
      logger.warn('SECURITY: e2ee key reservation budget exceeded', { requesterUserId: caller.userId });
      reply.header('Retry-After', String(budget.retryAfter));
      return sendError(reply, 429, 'Trop de demandes de clés. Patientez avant de réessayer.', { code: E2EE_ERROR_CODES.KEYS_BUDGET_EXCEEDED });
    }
    const devices = await deps.directory.reserveBundles({
      requesterUserId: caller.userId, targetUserId: target, deviceIds, spendOneTimeKeys: budget.spendOneTimeKeys,
    });
    return sendSuccess(reply, { userId: target, devices });
  }));

  fastify.get('/e2ee/keys/:userId/devices', { preValidation: [deps.auth] }, guarded(async (request, reply, caller) => {
    const target = await authorizedTarget(request, reply, caller);
    if (!target) return;
    return sendSuccess(reply, { userId: target, devices: await deps.directory.listDevices(target) });
  }));
}

function registerEnvelopeRoutes(fastify: FastifyInstance, deps: E2EERouteDeps): void {
  const preValidation = [deps.auth];

  fastify.get('/e2ee/envelopes', { preValidation }, guarded(async (request, reply, caller) => {
    const query = parsedOr400(reply, envelopeListQuery.safeParse(request.query ?? {}));
    if (!query) return;
    const envelopes = await deps.relay.listFor({ ...caller, ...query });
    return sendSuccess(reply, { envelopes, nextCursor: envelopes.at(-1)?.id ?? null });
  }));

  fastify.post('/e2ee/envelopes/ack', { preValidation }, guarded(async (request, reply, caller) => {
    const body = parsedOr400(reply, ackBody.safeParse(request.body));
    if (!body) return;
    return sendSuccess(reply, { deleted: await deps.relay.ack({ ...caller, ids: body.ids }) });
  }));
}

export function registerE2EERoutes(fastify: FastifyInstance, deps: E2EERouteDeps): void {
  registerDeviceRoutes(fastify, deps);
  registerKeyRoutes(fastify, deps);
  registerEnvelopeRoutes(fastify, deps);
}

export default async function e2eeRoutes(fastify: FastifyInstance): Promise<void> {
  const prisma = fastify.prisma;
  registerE2EERoutes(fastify, {
    auth: createUnifiedAuthMiddleware(prisma, { requireAuth: true, allowAnonymous: false }),
    directory: createE2EEDirectory({ prisma, verifier: libsignalSignatureVerifier(loadLibsignal) }),
    relay: createE2EEEnvelopeRelay({ prisma }),
    mayReadKeysOf: (requester, target) => mayReadKeysOf(prisma, requester, target),
    keyBudget: createKeyReservationBudget(fastify.redis ?? undefined),
    onEnrolled: enrolmentHook({ io: currentE2EEIO, announcements: deviceTrustRuntime(prisma).announcements }),
    closeBlockedUntil: (params) => closeBlockedUntil(prisma.userSession, params, new Date()),
    closeSession: createRetiredDeviceSessionCloser({
      invalidate: (sessionId) => invalidateSession(sessionId, 'user_revoked'),
      isLive: async ({ userId, sessionId }) =>
        (await prisma.userSession.findFirst({ where: { id: sessionId, userId, isValid: true, expiresAt: { gt: new Date() } }, select: { id: true } })) !== null,
      disconnect: async ({ userId, sessionId }) => {
        await disconnectSession({
          io: fastify.socketIOHandler?.getManager?.()?.getIO(),
          userId,
          sessionId,
          reason: 'user_revoke',
          onError: (error) => logger.warn('e2ee retired device socket not cut', { error }),
        });
      },
    }),
  });
}
