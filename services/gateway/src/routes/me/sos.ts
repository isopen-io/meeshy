import type { FastifyInstance } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { sosEndSchema, sosPositionUpdateSchema, sosSettingsUpdateSchema, sosTriggerSchema } from '@meeshy/shared/types/sos';
import { sosRelayDepsOf } from '../../services/sos/sosDeps';
import { endSos, ownSosState, triggerSos, updateSosPosition } from '../../services/sos/sosRelay';
import { readSosSettings, sosEndAllowed, writeSosSettings } from '../../services/sos/sosSettings';
import { isSosLockBusy } from '../../services/sos/sosStore';
import { ensureSosSweep } from '../../socketio/handlers/SosHandler';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendBadRequest, sendError, sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, sealedRelationLimiter } from '../relations/shared';
import { oncePerServer } from '../../utils/aggregate-blocks';
import type { DeviceSettingsBlock } from './device-settings-block';

const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const ackSchema = { type: 'object', properties: { userId: { type: 'string' }, kind: { type: 'string' }, at: { type: 'string' } } } as const;

/** L'état propre, déclaré CHAMP PAR CHAMP : rien d'autre que `SosOwnState` ne quitte la passerelle. */
const ownStateSchema = {
  type: 'object',
  nullable: true,
  properties: {
    startedAt: { type: 'string' },
    expiresAt: { type: 'string' },
    discreet: { type: 'boolean' },
    acks: { type: 'array', items: ackSchema },
    escalated: { type: 'boolean' },
    emergencyNumberDueAt: { type: 'string', nullable: true },
  },
} as const;
const settingsSchema = { type: 'object', properties: { escalationUserIds: { type: 'array', items: { type: 'string' } }, hasCancelCode: { type: 'boolean' } } } as const;
const sosErrors = { ...errorResponses, 403: errorResponseSchema, 503: errorResponseSchema } as const;

const busy = (error: unknown): boolean => isSosLockBusy(error);

/** Ce que `GET /me/sos/settings` sert, tel que `GET /me/device/settings` le réunit (#26646). */
export const sosSettingsBlock = oncePerServer((fastify): DeviceSettingsBlock => ({
  schema: settingsSchema,
  limiter: sealedRelationLimiter(fastify, 'me:hs9:s', 30),
  read: ({ prisma, userId }) => readSosSettings(prisma, userId),
}));

/**
 * LE SOS côté PERSONNE (#14148, SEC-01 ; #21115, VIE-02) : le déclenchement (un appui long), la
 * position en direct pendant l'heure du SOS, la fin (avec le code d'annulation s'il est réglé), l'état
 * propre (qui a vu, qui arrive, quand proposer le numéro d'urgence), et les réglages (Proches désignés
 * pour l'escalade, code). Aucun journal ne porte une position. Jamais un message de conversation.
 */
export default async function sosMeRoutes(fastify: FastifyInstance): Promise<void> {
  const triggers = sealedRelationLimiter(fastify, 'me:hs9:t', 20);
  const positions = sealedRelationLimiter(fastify, 'me:hs9:p', 120);
  const ends = sealedRelationLimiter(fastify, 'me:hs9:e', 10);
  const served = sosSettingsBlock(fastify);
  const settingsLimiter = served.limiter;
  const relayOf = () => sosRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });

  fastify.post('/sos', {
    onRequest: [fastify.authenticate],
    preHandler: [triggers.middleware()],
    schema: {
      description: 'Trigger an SOS: my Blood links are alerted at once with the position and battery I send. A second press while it runs re-alerts only the ones no device of theirs has received yet.',
      tags: ['me'],
      summary: 'Trigger an SOS',
      response: { 200: envelope({ type: 'object', properties: { state: ownStateSchema, reached: { type: 'number' } } }), ...sosErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = sosTriggerSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendBadRequest(reply, 'Déclenchement illisible');
    try {
      ensureSosSweep({ prisma: fastify.prisma, io: relationIoOf(fastify) });
      const outcome = await triggerSos(relayOf(), { userId: request.user!.userId, trigger: parsed.data });
      return sendSuccess(reply, { state: outcome.state, reached: outcome.reached });
    } catch (error) {
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'SOS_BUSY' });
      logError(fastify.log, 'SOS trigger error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.post('/sos/position', {
    onRequest: [fastify.authenticate],
    preHandler: [positions.middleware()],
    schema: {
      description: 'My live position (and battery) during an SOS. Ignored when no SOS is running.',
      tags: ['me'],
      summary: 'SOS live position',
      response: { 200: envelope({ type: 'object', properties: { active: { type: 'boolean' } } }), ...sosErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = sosPositionUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Position illisible');
    try {
      return sendSuccess(reply, { active: await updateSosPosition(relayOf(), { userId: request.user!.userId, ...parsed.data }) });
    } catch (error) {
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'SOS_BUSY' });
      logError(fastify.log, 'SOS position error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.post('/sos/end', {
    onRequest: [fastify.authenticate],
    preHandler: [ends.middleware()],
    schema: {
      description: 'End my SOS — with my cancel code when one is set. Everyone who received it is told.',
      tags: ['me'],
      summary: 'End my SOS',
      response: { 200: envelope({ type: 'object', properties: { ended: { type: 'boolean' } } }), ...sosErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = sosEndSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendBadRequest(reply, 'Code illisible');
    try {
      const userId = request.user!.userId;
      const allowed = await sosEndAllowed(fastify.prisma, { userId, code: parsed.data.code });
      if (allowed === 'code-required') return sendError(reply, 403, 'Code requis', { code: 'SOS_CODE_REQUIRED' });
      if (allowed === 'code-invalid') return sendError(reply, 403, 'Code incorrect', { code: 'SOS_CODE_INVALID' });
      return sendSuccess(reply, { ended: await endSos(relayOf(), userId) });
    } catch (error) {
      if (busy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'SOS_BUSY' });
      logError(fastify.log, 'SOS end error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get('/sos', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'My SOS in progress, if any: who saw it, who is coming, and when to offer the emergency number.',
      tags: ['me'],
      summary: 'My SOS in progress',
      response: { 200: envelope({ type: 'object', properties: { state: ownStateSchema } }), ...sosErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, { state: await ownSosState(relayOf(), request.user!.userId) });
    } catch (error) {
      logError(fastify.log, 'SOS state error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get('/sos/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'The Close links I designate to receive my SOS when no Blood link answers, and whether a cancel code is set.',
      tags: ['me'],
      summary: 'My SOS settings',
      response: { 200: envelope(settingsSchema), ...sosErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await served.read({ prisma: fastify.prisma, userId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'SOS settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put('/sos/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [settingsLimiter.middleware()],
    schema: {
      description: 'Designate the Close links who receive my SOS when no Blood link answers (none by default), and set or remove my cancel code. Once a code is set, removing or changing it, or removing a designated link, needs the current code; none of that is possible while an SOS runs.',
      tags: ['me'],
      summary: 'Update my SOS settings',
      response: { 200: envelope(settingsSchema), ...sosErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = sosSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      const userId = request.user!.userId;
      const written = await writeSosSettings(fastify.prisma, { userId, update: parsed.data, sosLive: async () => (await ownSosState(relayOf(), userId)) !== null });
      if (written.kind === 'sos-live') return sendError(reply, 409, 'Impossible pendant un SOS', { code: 'SOS_LIVE' });
      if (written.kind === 'code-required') return sendError(reply, 403, 'Code requis', { code: 'SOS_CODE_REQUIRED' });
      if (written.kind === 'code-invalid') return sendError(reply, 403, 'Code incorrect', { code: 'SOS_CODE_INVALID' });
      return sendSuccess(reply, written.settings);
    } catch (error) {
      logError(fastify.log, 'SOS settings write error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
