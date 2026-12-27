import type { FastifyInstance } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { activityConsentUpdateSchema, activityReportSchema } from '@meeshy/shared/types/activity';
import { ReachabilityBusyError } from '../../services/phoneReachability/phoneReachabilityStore';
import { activityRelayDepsOf } from '../../services/activity/activityDeps';
import { reportActivity, withdrawActivityConsent } from '../../services/activity/activityRelay';
import { readActivityConsentSettings, writeActivityConsent } from '../../services/activity/activitySettings';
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
const reportAckSchema = {
  type: 'object',
  properties: { recorded: { type: 'boolean' }, steps: { type: 'integer' }, distanceMeters: { type: 'integer' } },
} as const;
const activityErrors = { ...errorResponses, 403: errorResponseSchema, 503: errorResponseSchema } as const;

const busy = (error: unknown): boolean => error instanceof ReachabilityBusyError;

/** Ce que `GET /me/device/activity/settings` sert, tel que `GET /me/device/settings` le réunit (#26646). */
export const activitySettingsBlock = oncePerServer((fastify): DeviceSettingsBlock => ({
  schema: consentSchema,
  limiter: sealedRelationLimiter(fastify, 'me:hs4:s', 30),
  read: ({ prisma, userId }) => readActivityConsentSettings(prisma, userId),
}));

/**
 * MES PAS DU JOUR côté ÉMETTEUR (#18750, SAN-04) : le rapport du podomètre (jour local, pas, distance si
 * connue, fuseau — rien d'autre), et l'ACCORD EXPLICITE propre à l'activité, jamais actif par défaut,
 * refusé sous 15 ans déclarés. Le retrait ferme la collecte et efface l'état chez les Sangs. Aucun journal
 * ne porte de pas. Aucun push.
 */
export default async function deviceActivityMeRoutes(fastify: FastifyInstance): Promise<void> {
  const reports = sealedRelationLimiter(fastify, 'me:hs4:r', 30);
  const served = activitySettingsBlock(fastify);
  const settingsLimiter = served.limiter;
  const relayOf = () => activityRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });

  fastify.post('/device/activity', {
    onRequest: [fastify.authenticate],
    preHandler: [reports.middleware()],
    schema: {
      description: 'The step count (and distance when known) of my current LOCAL day, from the device pedometer. Rounded (steps to the lower hundred, distance to 100 m) and served to my Blood links only when the rounded value changes. Requires my explicit consent.',
      tags: ['me'],
      summary: 'Report my steps of the day',
      response: { 200: envelope(reportAckSchema), ...activityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = activityReportSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Rapport illisible');
    try {
      const outcome = await reportActivity(relayOf(), { userId: request.user!.userId, report: parsed.data });
      if (outcome.kind === 'consent-required') return sendError(reply, 403, 'Accord requis', { code: 'ACTIVITY_CONSENT_REQUIRED' });
      if (outcome.kind === 'wrong-day') return sendError(reply, 400, 'Ce jour n’est pas le jour local en cours', { code: 'ACTIVITY_REPORT_WRONG_DAY' });
      const { record } = outcome;
      return sendSuccess(reply, { recorded: outcome.kind === 'recorded', steps: record.steps, ...(record.distanceMeters === null ? {} : { distanceMeters: record.distanceMeters }) });
    } catch (error) {
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'ACTIVITY_BUSY' });
      logError(fastify.log, 'Activity report error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get('/device/activity/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'My explicit consent to share my steps of the day with my Blood links, and the version of the consent text currently in force.',
      tags: ['me'],
      summary: 'My steps sharing consent',
      response: { 200: envelope(consentSchema), ...activityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await served.read({ prisma: fastify.prisma, userId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Activity settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put('/device/activity/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'Give my explicit consent to share my steps of the day (current text version), or withdraw it — which stops collection and clears the state at every Blood link.',
      tags: ['me'],
      summary: 'Update my steps sharing consent',
      response: { 200: envelope(consentSchema), ...activityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = activityConsentUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      const userId = request.user!.userId;
      if (!parsed.data.consented) {
        await withdrawActivityConsent(relayOf(), userId, async () => {
          await writeActivityConsent(fastify.prisma, { userId, update: parsed.data, now: new Date() });
        });
        return sendSuccess(reply, await readActivityConsentSettings(fastify.prisma, userId));
      }
      const written = await writeActivityConsent(fastify.prisma, { userId, update: parsed.data, now: new Date() });
      if (written.kind === 'minor') return sendError(reply, 403, 'Accord réservé aux 15 ans et plus', { code: 'ACTIVITY_CONSENT_MINOR' });
      if (written.kind === 'stale-version') return sendError(reply, 400, 'Texte d’accord périmé', { code: 'ACTIVITY_CONSENT_VERSION_STALE' });
      return sendSuccess(reply, written.settings);
    } catch (error) {
      // Retrait : l'accord nul est DÉJÀ écrit (la loi ferme) ; le 503 fait rejouer l'effacement chez les Sangs.
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'ACTIVITY_BUSY' });
      logError(fastify.log, 'Activity settings write error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
