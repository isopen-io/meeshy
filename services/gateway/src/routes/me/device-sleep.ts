import type { FastifyInstance, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { sleepConsentUpdateSchema, sleepReportSchema } from '@meeshy/shared/types/sleep';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import { ReachabilityBusyError } from '../../services/phoneReachability/phoneReachabilityStore';
import { sleepRelayDepsOf } from '../../services/sleep/sleepDeps';
import { reportSleep, withdrawSleepConsent } from '../../services/sleep/sleepRelay';
import { readSleepConsentSettings, writeSleepConsent } from '../../services/sleep/sleepSettings';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendBadRequest, sendError, sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, relationLimiter } from '../relations/shared';
import { oncePerServer } from '../../utils/aggregate-blocks';
import type { DeviceSettingsBlock } from './device-settings-block';

const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const sessionIdOfRequest = (request: FastifyRequest): string | null => (request as UnifiedAuthRequest).authContext?.sessionId ?? null;
const consentSchema = {
  type: 'object',
  properties: { consentedAt: { type: 'string', nullable: true }, consentVersion: { type: 'string', nullable: true }, currentVersion: { type: 'string' } },
} as const;
const sleepErrors = { ...errorResponses, 403: errorResponseSchema, 503: errorResponseSchema } as const;

const REFUSAL = {
  'too-old': { status: 400, error: 'Début trop ancien', code: 'SLEEP_REPORT_TOO_OLD' },
  'in-future': { status: 400, error: 'Début dans le futur', code: 'SLEEP_REPORT_IN_FUTURE' },
  'consent-required': { status: 403, error: 'Accord requis', code: 'SLEEP_CONSENT_REQUIRED' },
} as const;

const busy = (error: unknown): boolean => error instanceof ReachabilityBusyError;

/** Ce que `GET /me/device/sleep/settings` sert, tel que `GET /me/device/settings` le réunit (#26646). */
export const sleepSettingsBlock = oncePerServer((fastify): DeviceSettingsBlock => ({
  schema: consentSchema,
  limiter: relationLimiter(fastify, 'me:sleep:s', 30),
  read: ({ prisma, userId }) => readSleepConsentSettings(prisma, userId),
}));

/**
 * Le SOMMEIL DÉDUIT côté ÉMETTEUR (#18740, TEL-04) : le rapport de l'appareil (un état, son début, sa
 * source — rien d'autre), et l'ACCORD EXPLICITE propre au sommeil, jamais actif par défaut, refusé
 * sous 15 ans déclarés. Le retrait répond 200 et efface l'état chez tous. Aucun journal ne porte
 * l'état ni son début.
 */
export default async function deviceSleepMeRoutes(fastify: FastifyInstance): Promise<void> {
  const reports = relationLimiter(fastify, 'me:sleep:r', 30);
  const served = sleepSettingsBlock(fastify);
  const settingsLimiter = served.limiter;
  const relayOf = () => sleepRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });

  fastify.post('/device/sleep', {
    onRequest: [fastify.authenticate],
    preHandler: [reports.middleware()],
    schema: {
      description: 'My device reports whether I am asleep or awake, inferred on the device or corrected by hand. Requires my explicit sleep consent. Never a conversation message.',
      tags: ['me'],
      summary: 'Sleep report',
      response: { 200: envelope({ type: 'object', properties: { recorded: { type: 'boolean' } } }), ...sleepErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = sleepReportSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Rapport illisible');
    try {
      const outcome = await reportSleep(relayOf(), { userId: request.user!.userId, sessionId: sessionIdOfRequest(request), report: parsed.data });
      if (outcome === 'recorded' || outcome === 'unchanged' || outcome === 'untracked') return sendSuccess(reply, { recorded: outcome === 'recorded' });
      const refusal = REFUSAL[outcome];
      return sendError(reply, refusal.status, refusal.error, { code: refusal.code });
    } catch (error) {
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'SLEEP_BUSY' });
      logError(fastify.log, 'Sleep report error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get('/device/sleep/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'My explicit consent to share my inferred sleep, and the version of the consent text currently in force.',
      tags: ['me'],
      summary: 'My sleep sharing consent',
      response: { 200: envelope(consentSchema), ...sleepErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await served.read({ prisma: fastify.prisma, userId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Sleep settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put('/device/sleep/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'Give my explicit consent to share my inferred sleep (current text version), or withdraw it — which stops collection and clears the state for everyone.',
      tags: ['me'],
      summary: 'Update my sleep sharing consent',
      response: { 200: envelope(consentSchema), ...sleepErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = sleepConsentUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      const userId = request.user!.userId;
      if (!parsed.data.consented) {
        await withdrawSleepConsent(relayOf(), userId, async () => {
          await writeSleepConsent(fastify.prisma, { userId, update: parsed.data, now: new Date() });
        });
        return sendSuccess(reply, await readSleepConsentSettings(fastify.prisma, userId));
      }
      const written = await writeSleepConsent(fastify.prisma, { userId, update: parsed.data, now: new Date() });
      if (written.kind === 'minor') return sendError(reply, 403, 'Accord réservé aux 15 ans et plus', { code: 'SLEEP_CONSENT_MINOR' });
      if (written.kind === 'stale-version') return sendError(reply, 400, 'Texte d’accord périmé', { code: 'SLEEP_CONSENT_VERSION_STALE' });
      return sendSuccess(reply, written.settings);
    } catch (error) {
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'SLEEP_BUSY' });
      logError(fastify.log, 'Sleep settings write error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
