import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { RELATION_RITUAL_PHASES } from '@meeshy/shared/types/socketio-events';
import { appVersionFloorPreHandler } from '../../middleware/app-version-floor';
import { sendBadRequest, sendInternalError, sendSuccess } from '../../utils/response';
import { logError } from '../../utils/logger';
import { getCacheStore } from '../../services/CacheStore';
import { runRitualPhase } from '../../services/relations/bloodRitual';
import { forgetFriends } from '../../services/relations/relationCaches';
import { relationIoOf } from '../../socketio/relationEvents';
import { refreshNowPlayingAfter } from '../../services/nowPlaying/nowPlayingDeps';
import { refreshBatteryAfter } from '../../services/battery/batteryDeps';
import { refreshSharedLocationAfter } from '../../services/sharedLocation/sharedLocationDeps';
import { errorResponses, otherUserOf, relationLimiter, sendCoded, userIdParams } from './shared';

const corpsRituel = z.object({
  phase: z.enum(RELATION_RITUAL_PHASES),
  token: z.string().optional(),
  // Lu par le rituel (#25261), qui ne scelle que l'accord au palier courant
  // `{ acceptsBloodBundle: true, version }` : les quatre booléens d'un ancien client rendent
  // 409 `RELATION_RITUAL_INVALID`, tout autre corps 400 `RELATION_CONSENT_REQUIRED`. Le corps
  // ne le filtre pas.
  consents: z.unknown().optional(),
});

/**
 * Le RITUEL du Sang (#13933) : `POST /relations/:userId/ritual { phase, token?, consents? }`.
 * `start` ouvre ou rejoint, `hold` se rejoue tant qu'on tient l'écran, `confirm` — des
 * DEUX côtés — achève. Détail et raisons : `services/relations/bloodRitual.ts`.
 */
export function registerRelationRitual(fastify: FastifyInstance): void {
  // Un `hold` se rejoue chaque seconde ou presque tant qu'on tient l'écran.
  const steps = relationLimiter(fastify, 'rel:ritual:u', 180);

  fastify.post<{ Params: { userId: string } }>('/:userId/ritual', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, steps.middleware()],
    schema: {
      description: 'Blood ritual: start (open or join), hold (keep the screen), confirm (with the acceptance of the current list of what Blood opens).',
      tags: ['relations'],
      summary: 'Blood ritual',
      params: userIdParams,
      body: {
        type: 'object',
        required: ['phase'],
        properties: {
          phase: { type: 'string', enum: [...RELATION_RITUAL_PHASES] },
          token: { type: 'string' },
          consents: { type: 'object', additionalProperties: true },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                token: { type: 'string' },
                requestId: { type: 'string' },
                expiresAt: { type: 'string' },
                holdWindowMs: { type: 'number' },
                held: { type: 'boolean' },
                completed: { type: 'boolean' },
                level: { type: 'string' },
              },
            },
          },
        },
        ...errorResponses,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      const otherId = otherUserOf(request, reply);
      if (otherId === null) return reply;

      const body = corpsRituel.parse(request.body);
      const outcome = await runRitualPhase(
        {
          prisma: fastify.prisma,
          cache: getCacheStore(),
          io: relationIoOf(fastify),
          now: () => new Date(),
          forgetFriends: (ids) => forgetFriends(fastify, ids),
          settleRequestNotification: async (receiverId, requestId) => {
            await fastify.notificationService?.markFriendRequestNotificationsAsRead(receiverId, requestId);
          },
          reportAfterSeal: (error) => logError(fastify.log, 'Blood ritual follow-up failed:', error),
        },
        { phase: body.phase, actorId: request.user!.userId, otherId, token: body.token, consents: body.consents },
      );

      if (outcome.ok === true && outcome.data.completed === true) {
        // #13934 — le Sang est scellé : le titre consenti au rituel remonte aussitôt.
        await refreshNowPlayingAfter(
          { prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logError(fastify.log, 'Now playing not refreshed after ritual:', error) },
          { userA: request.user!.userId, userB: otherId },
        );
        // #14147 — le Sang voit la batterie sans réglage : l'épisode en cours lui arrive.
        await refreshBatteryAfter(
          { prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logError(fastify.log, 'Battery not refreshed after ritual:', error) },
          { userA: request.user!.userId, userB: otherId },
        );
        // #16987 — le lien monte au Sang : la dernière position partagée revient chez l'autre, à la précision choisie.
        await refreshSharedLocationAfter(
          { prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logError(fastify.log, 'Shared location not refreshed after ritual:', error) },
          { userA: request.user!.userId, userB: otherId },
        );
      }
      return outcome.ok === true ? sendSuccess(reply, outcome.data) : sendCoded(reply, outcome.status, outcome.message, outcome.code);
    } catch (error) {
      if (error instanceof z.ZodError) return sendBadRequest(reply, 'Donnees invalides');
      logError(fastify.log, 'Blood ritual error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
