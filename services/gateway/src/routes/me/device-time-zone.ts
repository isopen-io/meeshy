import type { FastifyInstance } from 'fastify';
import { localTimeEmitterSettingsUpdateSchema, localTimeReportSchema } from '@meeshy/shared/types/local-time';
import { localTimeRelayDepsOf } from '../../services/localTime/localTimeDeps';
import { refreshLocalTimeAudience, reportLocalTime } from '../../services/localTime/localTimeRelay';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendBadRequest, sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, relationLimiter } from '../relations/shared';
import { oncePerServer } from '../../utils/aggregate-blocks';
import type { DeviceSettingsBlock } from './device-settings-block';

const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const emitterSettingsSchema = { type: 'object', properties: { sharingEnabled: { type: 'boolean' } } } as const;

/** Ce que `GET /me/device/time-zone/settings` sert, tel que `GET /me/device/settings` le réunit (#26646). */
export const timeZoneSettingsBlock = oncePerServer((fastify): DeviceSettingsBlock => ({
  schema: emitterSettingsSchema,
  limiter: relationLimiter(fastify, 'me:tz:s', 30),
  read: async ({ prisma, userId }) => {
    const row = (await prisma.user.findUnique({ where: { id: userId }, select: { localTimeSharingDisabledAt: true } })) as { readonly localTimeSharingDisabledAt?: Date | null } | null;
    return { sharingEnabled: (row?.localTimeSharingDisabledAt ?? null) === null };
  },
}));

/**
 * L'HEURE LOCALE côté ÉMETTEUR (#18739, TEL-03) : le fuseau IANA de l'appareil, et la coupure
 * globale. Couper efface l'heure chez tous ceux qui la voyaient ; rouvrir la leur renvoie.
 */
export default async function deviceTimeZoneMeRoutes(fastify: FastifyInstance): Promise<void> {
  const reports = relationLimiter(fastify, 'me:tz:r', 30);
  const served = timeZoneSettingsBlock(fastify);
  const settingsLimiter = served.limiter;
  const relayOf = () => localTimeRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });

  fastify.put('/device/time-zone', {
    onRequest: [fastify.authenticate],
    preHandler: [reports.middleware()],
    schema: {
      description: 'My device reports its IANA time zone — never a position. Never a conversation message.',
      tags: ['me'],
      summary: 'Device time zone report',
      response: { 200: envelope({ type: 'object', properties: { timeZone: { type: 'string' } } }), ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = localTimeReportSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Fuseau illisible');
    try {
      const timeZone = await reportLocalTime(relayOf(), { userId: request.user!.userId, timeZone: parsed.data.timeZone });
      if (timeZone === null) return sendBadRequest(reply, 'Fuseau illisible');
      return sendSuccess(reply, { timeZone });
    } catch (error) {
      logError(fastify.log, 'Time zone report error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get('/device/time-zone/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'Whether my Friends, Close and Blood links see my local time.',
      tags: ['me'],
      summary: 'My local time sharing',
      response: { 200: envelope(emitterSettingsSchema), ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await served.read({ prisma: fastify.prisma, userId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Local time settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put('/device/time-zone/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'Turn my local time sharing off or back on, for everyone at once.',
      tags: ['me'],
      summary: 'Update my local time sharing',
      response: { 200: envelope(emitterSettingsSchema), ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = localTimeEmitterSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      const userId = request.user!.userId;
      const sharingEnabled = parsed.data.sharingEnabled === true;
      await fastify.prisma.user.update({ where: { id: userId }, data: { localTimeSharingDisabledAt: sharingEnabled ? null : new Date() } });
      await refreshLocalTimeAudience(relayOf(), userId).catch((error: unknown) => logError(fastify.log, 'Local time not refreshed after global setting:', error));
      return sendSuccess(reply, { sharingEnabled });
    } catch (error) {
      logError(fastify.log, 'Local time settings write error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
