import type { FastifyInstance, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { motionEmitterSettingsUpdateSchema, motionReportSchema } from '@meeshy/shared/types/motion';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import { ReachabilityBusyError } from '../../services/phoneReachability/phoneReachabilityStore';
import { motionRelayDepsOf } from '../../services/motion/motionDeps';
import { cutMotionSharing, refreshMotionAudience, reportMotion } from '../../services/motion/motionRelay';
import { readMotionEmitterSettings, writeMotionEmitterSettings } from '../../services/motion/motionSettings';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendBadRequest, sendError, sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, relationLimiter } from '../relations/shared';
import { oncePerServer } from '../../utils/aggregate-blocks';
import type { DeviceSettingsBlock } from './device-settings-block';

const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const sessionIdOfRequest = (request: FastifyRequest): string | null => (request as UnifiedAuthRequest).authContext?.sessionId ?? null;
const emitterSettingsSchema = { type: 'object', properties: { sharingEnabled: { type: 'boolean' } } } as const;
const motionErrors = { ...errorResponses, 503: errorResponseSchema } as const;

const REFUSAL = {
  'too-old': { error: 'Début trop ancien', code: 'MOTION_REPORT_TOO_OLD' },
  'in-future': { error: 'Début dans le futur', code: 'MOTION_REPORT_IN_FUTURE' },
} as const;

const busy = (error: unknown): boolean => error instanceof ReachabilityBusyError;

/** Ce que `GET /me/device/motion/settings` sert, tel que `GET /me/device/settings` le réunit (#26646). */
export const motionSettingsBlock = oncePerServer((fastify): DeviceSettingsBlock => ({
  schema: emitterSettingsSchema,
  limiter: relationLimiter(fastify, 'me:motion:s', 30),
  read: ({ prisma, userId }) => readMotionEmitterSettings(prisma, userId),
}));

/**
 * LE MODE DE DÉPLACEMENT côté ÉMETTEUR (#18742, TEL-06) : le rapport du téléphone suivi (un mode et son
 * début — rien d'autre, jamais une position) et la coupure globale. Un autre appareil, ou une collecte
 * fermée, reçoit `recorded: false` et rien ne change. Couper efface l'état chez tous. Aucun journal ne
 * porte le mode ni son début.
 */
export default async function deviceMotionMeRoutes(fastify: FastifyInstance): Promise<void> {
  const reports = relationLimiter(fastify, 'me:motion:r', 30);
  const served = motionSettingsBlock(fastify);
  const settingsLimiter = served.limiter;
  const relayOf = () => motionRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });

  fastify.post('/device/motion', {
    onRequest: [fastify.authenticate],
    preHandler: [reports.middleware()],
    schema: {
      description: 'My phone reports how I am moving (walking, cycling, automotive, transit, stationary) and since when — never where. Never a conversation message.',
      tags: ['me'],
      summary: 'Motion mode report',
      response: { 200: envelope({ type: 'object', properties: { recorded: { type: 'boolean' } } }), ...motionErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = motionReportSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Rapport illisible');
    try {
      const outcome = await reportMotion(relayOf(), { userId: request.user!.userId, sessionId: sessionIdOfRequest(request), report: parsed.data });
      if (outcome === 'too-old' || outcome === 'in-future') return sendError(reply, 400, REFUSAL[outcome].error, { code: REFUSAL[outcome].code });
      return sendSuccess(reply, { recorded: outcome === 'recorded' });
    } catch (error) {
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'MOTION_BUSY' });
      logError(fastify.log, 'Motion report error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get('/device/motion/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'Whether my Blood links see how I am moving (the per-person choice lives under /relations/:userId/motion/settings).',
      tags: ['me'],
      summary: 'My motion sharing',
      response: { 200: envelope(emitterSettingsSchema), ...motionErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await served.read({ prisma: fastify.prisma, userId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Motion settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put('/device/motion/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'Turn my motion sharing off or back on, for everyone at once. Off stops collection and clears the state for everyone.',
      tags: ['me'],
      summary: 'Update my motion sharing',
      response: { 200: envelope(emitterSettingsSchema), ...motionErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = motionEmitterSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      const userId = request.user!.userId;
      const update = { sharingEnabled: parsed.data.sharingEnabled };
      if (!update.sharingEnabled) {
        await cutMotionSharing(relayOf(), userId, async () => {
          await writeMotionEmitterSettings(fastify.prisma, { userId, update, now: new Date() });
        });
        return sendSuccess(reply, await readMotionEmitterSettings(fastify.prisma, userId));
      }
      const settings = await writeMotionEmitterSettings(fastify.prisma, { userId, update, now: new Date() });
      await refreshMotionAudience(relayOf(), userId).catch((error: unknown) => logError(fastify.log, 'Motion not refreshed after global setting:', error));
      return sendSuccess(reply, settings);
    } catch (error) {
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'MOTION_BUSY' });
      logError(fastify.log, 'Motion settings write error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
