/**
 * `POST /auth/sessions/revoke` — fermer une SÉLECTION de ses sessions (#21181).
 *
 * - Seules les sessions actives de l'appelant se ferment ; un identifiant
 *   inconnu, échu ou d'un autre compte est ignoré sans le dire (rien ne
 *   révèle l'existence d'une session d'autrui).
 * - La session qui appelle ne se ferme pas ici : c'est `POST /auth/logout`.
 * - Avant 72 h d'ancienneté, une session ouverte AVANT celle qui appelle ne se
 *   ferme pas : 403 `DEVICE_TOO_RECENT`, et rien n'est fermé. Un appareil ancien
 *   ferme toujours un appareil récent.
 * - Chaque session fermée voit SON socket coupé (#4213).
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { errorResponseSchema } from '@meeshy/shared/types';
import { deviceTooRecentResponseSchema } from '@meeshy/shared/types/device-seniority';
import type { AuthRouteContext } from './types';
import { currentSessionOf } from '../../services/auth/current-session';
import {
  loadCallerSession,
  selectionBlockedUntil,
  sendCallerSessionRequired,
  sendDeviceTooRecent,
} from '../../services/auth/device-seniority-gate';
import { disconnectSession } from '../../socketio/disconnectSession';
import { sendBadRequest, sendInternalError, sendSuccess } from '../../utils/response';
import { logError, logWarn } from '../../utils/logger';

export const SESSION_SELECTION_MAX = 50;

export const sessionSelectionSchema = z.object({
  sessionIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1).max(SESSION_SELECTION_MAX),
});

export const sessionSelectionBodySchema = {
  type: 'object',
  required: ['sessionIds'],
  properties: {
    sessionIds: {
      type: 'array',
      minItems: 1,
      maxItems: SESSION_SELECTION_MAX,
      items: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
    },
  },
} as const;

export const sessionSelectionResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      properties: {
        revokedCount: { type: 'number' },
        revokedSessionIds: { type: 'array', items: { type: 'string' } },
      },
    },
  },
} as const;

export function registerSessionSelectionRoutes(context: AuthRouteContext): void {
  const { fastify, authService } = context;

  fastify.post('/sessions/revoke', {
    schema: {
      description: 'Close a selection of your own sessions (#21181). Before 72 h of seniority, the calling device cannot close a session opened before its own (403 DEVICE_TOO_RECENT). The calling session itself is refused (use POST /auth/logout).',
      tags: ['auth', 'sessions'],
      summary: 'Revoke selected sessions',
      body: sessionSelectionBodySchema,
      response: {
        200: sessionSelectionResponseSchema,
        400: errorResponseSchema,
        401: errorResponseSchema,
        403: deviceTooRecentResponseSchema,
        500: errorResponseSchema,
      },
    },
    preValidation: [fastify.authenticate],
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const parsed = sessionSelectionSchema.safeParse(request.body);
      if (!parsed.success) return sendBadRequest(reply, 'Invalid session selection', { code: 'VALIDATION_ERROR' });

      const userId = request.user!.userId;
      const courante = currentSessionOf(request);
      const caller = await loadCallerSession(context.prisma.userSession, { userId, sessionId: courante.sessionId });
      if (!caller) return sendCallerSessionRequired(reply);

      const wanted = new Set(parsed.data.sessionIds);
      if (wanted.has(caller.sessionId)) {
        return sendBadRequest(reply, 'The current session cannot be closed here', { code: 'CURRENT_SESSION_NOT_REVOCABLE' });
      }

      const targets = (await authService.getUserActiveSessions(userId, courante))
        .filter((session) => wanted.has(session.id) && !session.isCurrentSession);

      const refusee = selectionBlockedUntil(caller, targets, new Date());
      if (refusee) return sendDeviceTooRecent(reply, 'revoke_others', refusee);

      const io = fastify.socketIOHandler?.getManager?.()?.getIO();
      const revokedSessionIds: string[] = [];
      for (const target of targets) {
        if (!(await authService.revokeSession(target.id, 'user_revoked'))) continue;
        revokedSessionIds.push(target.id);
        await disconnectSession({
          io,
          userId,
          sessionId: target.id,
          reason: 'user_revoke',
          message: 'This device was signed out from another device.',
          onError: (error) => logWarn(fastify.log, '[AUTH] socket cut failed on selected revoke', error),
        });
      }

      return sendSuccess(reply, { revokedCount: revokedSessionIds.length, revokedSessionIds });
    } catch (error) {
      logError(fastify.log, '[AUTH] selected sessions revoke failed', error);
      return sendInternalError(reply, 'Erreur lors de la révocation des sessions');
    }
  });
}
