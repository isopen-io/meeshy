/**
 * LES ROUTES DU DÉFI DE GROUPE (#21062, tranche 2 de #17380) — le contrat est dans
 * `@meeshy/shared/types/game-group-challenge` (`GAME_GROUP_CHALLENGE_ROUTES`, le code de refus, les charges) ;
 * cette route n'en invente aucun.
 *
 *   GET  /me/game/group-challenges/:conversationId          la semaine du défi : proposés et choisi
 *   POST /me/game/group-challenges/:conversationId/choose   choisir un défi proposé, une fois par semaine et par groupe
 *
 * L'utilisateur est celui de l'authentification. Un refus (non-membre ou conversation inconnue, pas un groupe, déjà
 * choisi, hors des défis proposés) est un 409 `GROUP_CHALLENGE_NOT_ALLOWED` avec sa `reason`. La réponse est sous
 * schéma STRICT : ni qui a choisi, ni quand. L'avancée du défi retenu (#21145) ne sert que des nombres : le total, ma
 * part, la cible, fini ou non, et le signe.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { GroupChallengeService } from '../../services/game/GroupChallengeService';
import { gameRateLimitConfig, refusalResponse, requestIdSchema, runGameWrite } from './game-shared';

const reasonedErrors = { 401: errorResponseSchema, 409: refusalResponse, 429: errorResponseSchema, 500: errorResponseSchema } as const;

const offerSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['key', 'partTarget', 'commonTarget'],
  properties: { key: { type: 'string' }, partTarget: { type: 'integer' }, commonTarget: { type: 'integer' } },
} as const;

/** L'avancée du défi retenu (#21145) : des nombres et deux drapeaux, ni part d'autrui ni heure. */
const progressSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['total', 'mine', 'commonTarget', 'done', 'sign'],
  properties: {
    total: { type: 'integer' },
    mine: { type: 'integer' },
    commonTarget: { type: 'integer' },
    done: { type: 'boolean' },
    sign: { type: 'boolean' },
  },
} as const;

const weekResponse = {
  type: 'object',
  additionalProperties: false,
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      additionalProperties: false,
      required: ['weekKey', 'eligible', 'proposals', 'chosen'],
      properties: {
        weekKey: { type: 'string' },
        eligible: { type: 'boolean' },
        proposals: { type: 'array', items: offerSchema },
        chosen: { anyOf: [offerSchema, { type: 'null' }] },
        progress: { anyOf: [progressSchema, { type: 'null' }] },
      },
    },
  },
} as const;

const conversationParams = {
  type: 'object',
  required: ['conversationId'],
  properties: { conversationId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
} as const;

type ConversationParams = { conversationId: string };

export async function meGameGroupChallengeRoutes(fastify: FastifyInstance) {
  const challenges = new GroupChallengeService(fastify.prisma);

  fastify.get(
    '/game/group-challenges/:conversationId',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: gameRateLimitConfig('group-challenge-week', 60, false) },
      schema: {
        description:
          'La semaine du défi de groupe d’une conversation (#17380) : les trois défis proposés (aucun défi de langue en conversation chiffrée de bout en bout) et celui que le groupe a choisi. ' +
          'Réservé aux membres vivants ; ni qui a choisi, ni quand.',
        tags: ['me', 'game'],
        summary: 'Get the group challenge week of a conversation',
        params: conversationParams,
        response: { 200: weekResponse, ...reasonedErrors },
      },
    },
    (request: FastifyRequest<{ Params: ConversationParams }>, reply: FastifyReply) =>
      runGameWrite(request, reply, (userId) => challenges.week({ userId, conversationId: request.params.conversationId })),
  );

  fastify.post(
    '/game/group-challenges/:conversationId/choose',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: gameRateLimitConfig('group-challenge-choose', 20, false) },
      schema: {
        description:
          'Choisit un des défis proposés au groupe cette semaine (#17380), une fois par semaine et par conversation ; rejouer le même choix rend le même état. ' +
          'La cible commune se fige au choix.',
        tags: ['me', 'game'],
        summary: 'Choose the group challenge of the week',
        params: conversationParams,
        body: {
          type: 'object',
          required: ['requestId', 'templateKey'],
          properties: { requestId: requestIdSchema, templateKey: { type: 'string', minLength: 1, maxLength: 64 } },
          additionalProperties: false,
        },
        response: { 200: weekResponse, ...reasonedErrors },
      },
    },
    (request: FastifyRequest<{ Params: ConversationParams; Body: { requestId: string; templateKey: string } }>, reply: FastifyReply) =>
      runGameWrite(request, reply, (userId) =>
        challenges.choose({ userId, conversationId: request.params.conversationId, templateKey: request.body.templateKey }),
      ),
  );
}
