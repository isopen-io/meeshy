import type { FastifyInstance } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { unwellConsentUpdateSchema, unwellDeclareSchema } from '@meeshy/shared/types/unwell';
import { ReachabilityBusyError } from '../../services/phoneReachability/phoneReachabilityStore';
import { unwellRelayDepsOf } from '../../services/unwell/unwellDeps';
import { clearUnwell, declareUnwell, withdrawUnwellConsent } from '../../services/unwell/unwellRelay';
import { readUnwellConsentSettings, writeUnwellConsent } from '../../services/unwell/unwellSettings';
import { ensureAlertResendSweep } from '../../socketio/handlers/AlertResendHandler';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendBadRequest, sendError, sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, sealedRelationLimiter } from '../relations/shared';
import { oncePerServer } from '../../utils/aggregate-blocks';
import type { DeviceSettingsBlock } from './device-settings-block';

const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const consentSchema = {
  type: 'object',
  properties: { consentedAt: { type: 'string', nullable: true }, consentVersion: { type: 'string', nullable: true }, currentVersion: { type: 'string' } },
} as const;
const declareAckSchema = {
  type: 'object',
  properties: { recorded: { type: 'boolean' }, since: { type: 'string' }, expiresAt: { type: 'string' }, servedCount: { type: 'integer' } },
} as const;
const unwellErrors = { ...errorResponses, 403: errorResponseSchema, 503: errorResponseSchema } as const;

const busy = (error: unknown): boolean => error instanceof ReachabilityBusyError;

/** Ce que `GET /me/health/unwell/settings` sert, tel que `GET /me/device/settings` le réunit (#26646). */
export const unwellSettingsBlock = oncePerServer((fastify): DeviceSettingsBlock => ({
  schema: consentSchema,
  limiter: sealedRelationLimiter(fastify, 'me:hs2:s', 30),
  read: ({ prisma, userId }) => readUnwellConsentSettings(prisma, userId),
}));

/**
 * « JE NE ME SENS PAS BIEN » côté ÉMETTEUR (#18749, SAN-02) : la déclaration (un état FERMÉ, rien
 * d'autre), « ça va mieux », et l'ACCORD EXPLICITE propre au malaise — jamais actif par défaut, refusé
 * sous 15 ans déclarés. Le retrait de l'accord ferme la collecte et efface l'état chez les Sangs. Aucun
 * journal ne porte l'instant d'un malaise. Jamais un message de conversation.
 */
export default async function healthUnwellMeRoutes(fastify: FastifyInstance): Promise<void> {
  const declarations = sealedRelationLimiter(fastify, 'me:hs2:d', 20);
  const served = unwellSettingsBlock(fastify);
  const settingsLimiter = served.limiter;
  const relayOf = () => unwellRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });

  fastify.post('/health/unwell', {
    onRequest: [fastify.authenticate],
    preHandler: [declarations.middleware()],
    schema: {
      description: '« I do not feel well » — tells my Blood links in one gesture (event, neutral push). A closed state, no free text. Requires my explicit consent. Never a conversation message.',
      tags: ['me'],
      summary: 'Declare I do not feel well',
      response: { 200: envelope(declareAckSchema), ...unwellErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = unwellDeclareSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Déclaration illisible');
    try {
      ensureAlertResendSweep({ prisma: fastify.prisma, io: relationIoOf(fastify) });
      const outcome = await declareUnwell(relayOf(), { userId: request.user!.userId });
      if (outcome.kind === 'consent-required') return sendError(reply, 403, 'Accord requis', { code: 'UNWELL_CONSENT_REQUIRED' });
      return sendSuccess(reply, { recorded: outcome.kind === 'recorded', since: outcome.state.since, expiresAt: outcome.state.expiresAt, servedCount: outcome.servedCount });
    } catch (error) {
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'UNWELL_BUSY' });
      logError(fastify.log, 'Unwell declaration error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.delete('/health/unwell', {
    onRequest: [fastify.authenticate],
    preHandler: [declarations.middleware()],
    schema: {
      description: '« I feel better » — clears the state at every Blood link who saw it and lifts the banner.',
      tags: ['me'],
      summary: 'I feel better',
      response: { 200: envelope({ type: 'object', properties: { cleared: { type: 'boolean' } } }), ...unwellErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, { cleared: await clearUnwell(relayOf(), request.user!.userId) });
    } catch (error) {
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'UNWELL_BUSY' });
      logError(fastify.log, 'Unwell clear error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get('/health/unwell/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'My explicit consent to « I do not feel well » alerts, and the version of the consent text currently in force.',
      tags: ['me'],
      summary: 'My unwell alert consent',
      response: { 200: envelope(consentSchema), ...unwellErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await served.read({ prisma: fastify.prisma, userId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Unwell settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put('/health/unwell/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'Give my explicit consent to « I do not feel well » alerts (current text version), or withdraw it — which stops collection and clears any declared state.',
      tags: ['me'],
      summary: 'Update my unwell alert consent',
      response: { 200: envelope(consentSchema), ...unwellErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = unwellConsentUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      const userId = request.user!.userId;
      if (!parsed.data.consented) {
        await withdrawUnwellConsent(relayOf(), userId, async () => {
          await writeUnwellConsent(fastify.prisma, { userId, update: parsed.data, now: new Date() });
        });
        return sendSuccess(reply, await readUnwellConsentSettings(fastify.prisma, userId));
      }
      const written = await writeUnwellConsent(fastify.prisma, { userId, update: parsed.data, now: new Date() });
      if (written.kind === 'minor') return sendError(reply, 403, 'Accord réservé aux 15 ans et plus', { code: 'UNWELL_CONSENT_MINOR' });
      if (written.kind === 'stale-version') return sendError(reply, 400, 'Texte d’accord périmé', { code: 'UNWELL_CONSENT_VERSION_STALE' });
      return sendSuccess(reply, written.settings);
    } catch (error) {
      // Retrait : l'accord nul est DÉJÀ écrit (la loi ferme) ; le 503 fait rejouer l'effacement chez les Sangs.
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'UNWELL_BUSY' });
      logError(fastify.log, 'Unwell settings write error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
