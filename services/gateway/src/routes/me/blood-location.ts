import type { FastifyInstance } from 'fastify';
import { bloodLocationPayloadSchema, bloodLocationSettingsPayloadSchema } from '@meeshy/shared/types/blood-location';
import { refusedAsBloodLocked } from '../relations/blood-lock';
import {
  eraseBloodLocationHistory,
  listBloodLocationConsultations,
  recordBloodLocation,
  updateBloodLocationSettings,
} from '../../services/bloodLocation/bloodLocationService';
import { bloodLocationDepsOf } from '../../services/bloodLocation/bloodLocationDeps';
import { refreshInactivityServedAfter } from '../../services/inactivityCheck/inactivityDeps';
import { refreshMotionAfterVeil } from '../../services/motion/motionDeps';
import { refreshBloodDistanceBetweenOf, refreshBloodDistancesAfterMoveOf, refreshBloodDistancesAroundOf } from '../../services/bloodDistance/bloodDistanceDeps';
import { relationIoOf } from '../../socketio/relationEvents';
import { setLocationGhostAfter } from '../../services/sharedLocation/sharedLocationDeps';
import { appVersionFloorPreHandler } from '../../middleware/app-version-floor';
import { logError } from '../../utils/logger';
import { sendBadRequest, sendInternalError, sendSuccess } from '../../utils/response';
import { bloodLocationGate } from '../bloodLocationGate';
import { errorResponses, relationLimiter } from '../relations/shared';

/**
 * La position du Sang côté COMPTE (#13937) : enregistrer un point, effacer son historique, lire son
 * journal de consultations, régler fantôme et rayon. Hors drapeau, tout répond 404 comme une route
 * inconnue ; le client apprend si la fonction lui est ouverte par `GET /relations/config`
 * (`services.bloodLocation`), là où il lit déjà l'interrupteur du Bring — aucune route de plus.
 *
 * Le point arrive par REST et non par socket : les changements significatifs d'iOS réveillent l'app
 * quelques secondes, sans socket ouverte (`location:live-*` suppose une conversation connectée).
 */
export default async function bloodLocationMeRoutes(fastify: FastifyInstance): Promise<void> {
  const writes = relationLimiter(fastify, 'rel:blood-loc:w', 120);
  const reads = relationLimiter(fastify, 'rel:blood-loc:r', 60);
  const depsOf = () => bloodLocationDepsOf({ prisma: fastify.prisma, io: fastify.socketIOHandler?.getManager?.()?.getIO() as never, report: (error) => logError(fastify.log, 'Blood location side effect:', error) });
  const ghostParamsOf = () => ({ prisma: fastify.prisma, io: fastify.socketIOHandler?.getManager?.()?.getIO() as never, report: (error: unknown) => logError(fastify.log, 'Location ghost side effect:', error) });
  const distanceParamsOf = () => ({ prisma: fastify.prisma, io: relationIoOf(fastify), report: (error: unknown) => logError(fastify.log, 'Blood distance not refreshed:', error) });
  const sink = { type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'object', additionalProperties: true } } } as const;

  fastify.post('/location/blood', {
    onRequest: [fastify.authenticate],
    preHandler: [bloodLocationGate, appVersionFloorPreHandler, writes.middleware()],
    schema: { description: 'Record a point of my Blood location history (sealed, 30 days).', tags: ['me'], summary: 'Record a Blood location point', response: { 200: sink, ...errorResponses }, security: [{ bearerAuth: [] }] },
  }, async (request, reply) => {
    const parsed = bloodLocationPayloadSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Position illisible');
    try {
      const userId = request.user!.userId;
      const result = await recordBloodLocation(depsOf(), userId, parsed.data);
      // #18752 — la distance se recalcule APRÈS la réponse, jamais sur le chemin du point.
      if (result.recorded) void refreshBloodDistancesAfterMoveOf(distanceParamsOf(), userId).catch((error: unknown) => logError(fastify.log, 'Blood distance not refreshed:', error));
      return sendSuccess(reply, result);
    } catch (error) {
      logError(fastify.log, 'Blood location record error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.delete('/location/history', {
    onRequest: [fastify.authenticate],
    preHandler: [bloodLocationGate, appVersionFloorPreHandler, writes.middleware()],
    schema: { description: 'Erase my whole Blood location history.', tags: ['me'], summary: 'Erase my location history', response: { 200: sink, ...errorResponses }, security: [{ bearerAuth: [] }] },
  }, async (request, reply) => {
    try {
      const erased = await eraseBloodLocationHistory(depsOf(), request.user!.userId);
      await refreshInactivityServedAfter({ prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logError(fastify.log, 'Inactivity not refreshed after history erase:', error) }, request.user!.userId);
      await refreshBloodDistancesAroundOf(distanceParamsOf(), request.user!.userId);
      return sendSuccess(reply, erased);
    } catch (error) {
      logError(fastify.log, 'Blood location erase error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get('/location/consultations', {
    onRequest: [fastify.authenticate],
    preHandler: [bloodLocationGate, appVersionFloorPreHandler, reads.middleware()],
    schema: { description: 'Who read my Blood location history (visible to me only).', tags: ['me'], summary: 'My location consultations', response: { 200: sink, ...errorResponses }, security: [{ bearerAuth: [] }] },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await listBloodLocationConsultations(depsOf(), request.user!.userId));
    } catch (error) {
      logError(fastify.log, 'Blood location journal error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put('/location/blood-settings', {
    onRequest: [fastify.authenticate],
    preHandler: [bloodLocationGate, appVersionFloorPreHandler, writes.middleware()],
    schema: { description: 'Ghost mode (global or per person) and proximity radius (per person).', tags: ['me'], summary: 'Blood location settings', response: { 200: sink, ...errorResponses }, security: [{ bearerAuth: [] }] },
  }, async (request, reply) => {
    const parsed = bloodLocationSettingsPayloadSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      if (parsed.data.userId === undefined && parsed.data.ghost !== undefined) {
        await setLocationGhostAfter(ghostParamsOf(), request.user!.userId, parsed.data.ghost);
        return sendSuccess(reply, { ok: true });
      }
      // #20361 — se cacher d'un Sang pour qui j'ai accepté la liste du Sang : 409, rien n'est écrit.
      const target = parsed.data.userId?.toLowerCase();
      if (target && (await refusedAsBloodLocked(fastify.prisma, reply, { ownerId: request.user!.userId, otherId: target, cuts: parsed.data.ghost === true, minorExempt: true }))) return reply;
      const result = await updateBloodLocationSettings(depsOf(), request.user!.userId, { ...parsed.data, ...(parsed.data.userId ? { userId: parsed.data.userId.toLowerCase() } : {}) });
      if (!result.ok) return sendBadRequest(reply, 'Réglage refusé');
      await refreshInactivityServedAfter({ prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logError(fastify.log, 'Inactivity not refreshed after location settings:', error) }, request.user!.userId);
      await refreshMotionAfterVeil({ prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logError(fastify.log, 'Motion not refreshed after location settings:', error) }, request.user!.userId);
      if (target) await refreshBloodDistanceBetweenOf(distanceParamsOf(), { userA: request.user!.userId, userB: target });
      return sendSuccess(reply, result);
    } catch (error) {
      logError(fastify.log, 'Blood location settings error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
