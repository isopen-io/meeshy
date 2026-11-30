/**
 * LES ÉCRITURES DU JEU MEESHY (#9375, #9376, #9378) — le contrat est dans
 * `@meeshy/shared/types/game-routes` (adresses, codes d'erreur) et
 * `@meeshy/shared/types/game` (schémas) ; cette route n'en invente aucun.
 *
 *   POST /me/game/missions/:missionId/reroll   changer une mission (1 Meesh, 1×/jour)
 *   POST /me/game/chest/claim                  ouvrir le coffre du jour
 *   POST /me/game/flame/freezes                acheter un gel (1 Meesh, 2 en réserve)
 *   POST /me/game/flame/relight                rallumer une Flamme (3 Meeshes, 48 h, 1×/mois)
 *   POST /me/game/flame/pause                  annoncer une veille de 1 à 7 jours (1×/trimestre)
 *   POST /me/game/flame/goal                   choisir l'objectif de Flamme (7, 14, 30 jours, puis la marche suivante)
 *   POST /me/game/guide/seen                   mémoriser les clés de guide vues
 *
 * Aucune ne prend d'`userId` : l'utilisateur est celui de l'authentification.
 * Toutes portent un `requestId` (8 à 64 caractères) qui les rend idempotentes —
 * rejouer une écriture rend son résultat, jamais une seconde écriture. Un REFUS
 * de l'état du compte est un 409 avec le code du contrat ; un corps mal formé,
 * un 400.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { FLAME_PAUSE_MAX_DAYS, FLAME_PAUSE_MIN_DAYS } from '@meeshy/shared/utils/game/flame-pause';
import { FLAME_GOAL_LADDER } from '@meeshy/shared/utils/game/flame-goal';
import type { EngagementAxisKey } from '@meeshy/shared/types/engagement';
import { EngagementService } from '../../services/engagement/EngagementService';
import { getEngagementEmitIO } from '../../services/engagement/engagement-emit-registry';
import { FlameService } from '../../services/game/FlameService';
import { GameBlockService } from '../../services/game/GameBlockService';
import { MissionService } from '../../services/game/MissionService';
import { PersonalMissionService } from '../../services/game/PersonalMissionService';
import { gameRateLimitConfig, okResponse, refusalResponse, requestIdSchema, runGameWrite, writeBody } from './game-shared';
import { meGameArchiveRoutes } from './game-archive';
import { meGameSeasonCalendarRoutes } from './game-season-calendar';
import { meGameWave2Routes } from './game-wave2';
import { meGamePhotoRoutes } from './game-photo';
import { meGameGroupChallengeRoutes } from './game-group-challenge';
import type { PackIndex } from '../../services/packs/PackIndex';

export type GameRoutesOptions = {
  /** Le crédit des points de jeu — l'`EngagementService` partagé, remplaçable en test. */
  readonly engagement?: { creditGamePoints(userId: string, points: number, axisKey: EngagementAxisKey): Promise<void> };
  /** Le registre des packs de cadres que l'atmosphère installe (#10162) ; absent : celui lu au démarrage. */
  readonly packIndex?: PackIndex;
};

const pauseBody = {
  type: 'object',
  required: ['requestId', 'days'],
  properties: {
    requestId: requestIdSchema,
    days: { type: 'integer', minimum: FLAME_PAUSE_MIN_DAYS, maximum: FLAME_PAUSE_MAX_DAYS },
  },
  additionalProperties: false,
} as const;

const goalBody = {
  type: 'object',
  required: ['requestId', 'target'],
  properties: {
    requestId: requestIdSchema,
    target: { type: 'integer', enum: [...FLAME_GOAL_LADDER] },
  },
  additionalProperties: false,
} as const;

const guideBody = {
  type: 'object',
  required: ['requestId', 'keys'],
  properties: {
    requestId: requestIdSchema,
    keys: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'string', minLength: 1, maxLength: 64 } },
  },
  additionalProperties: false,
} as const;

export async function meGameRoutes(fastify: FastifyInstance, options: GameRoutesOptions = {}) {
  const engagement = options.engagement ?? new EngagementService(fastify.prisma);
  const creditPoints = (userId: string, points: number, axisKey: EngagementAxisKey) =>
    engagement.creditGamePoints(userId, points, axisKey);
  const missions = new MissionService(fastify.prisma, { creditPoints, emitIO: getEngagementEmitIO });
  const flame = new FlameService(fastify.prisma);
  const blocks = new GameBlockService(fastify.prisma, { missions, personal: new PersonalMissionService(fastify.prisma, { missions }) });

  const write = runGameWrite;

  fastify.post(
    '/game/missions/:missionId/reroll',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: gameRateLimitConfig('reroll', 10, true) },
      schema: {
        description: 'Change UNE mission du jour : 1 Meesh, une fois par jour, même difficulté (#9376). Idempotent par `requestId`.',
        tags: ['me', 'game'],
        summary: 'Reroll a daily mission',
        params: { type: 'object', required: ['missionId'], properties: { missionId: { type: 'string', minLength: 1, maxLength: 64 } } },
        body: writeBody,
        response: { 200: okResponse, 401: errorResponseSchema, 409: refusalResponse, 429: errorResponseSchema, 500: errorResponseSchema },
      },
    },
    (request: FastifyRequest<{ Params: { missionId: string }; Body: { requestId: string } }>, reply: FastifyReply) =>
      write(request, reply, (userId) =>
        missions.reroll({ userId, missionId: request.params.missionId, requestId: request.body.requestId }),
      ),
  );

  fastify.post(
    '/game/chest/claim',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: gameRateLimitConfig('chest', 10, true) },
      schema: {
        description: 'Ouvre le coffre du jour, réclamable une fois les trois missions faites (#9375). Idempotent.',
        tags: ['me', 'game'],
        summary: 'Claim the daily chest',
        body: writeBody,
        response: { 200: okResponse, 401: errorResponseSchema, 409: refusalResponse, 429: errorResponseSchema, 500: errorResponseSchema },
      },
    },
    (request: FastifyRequest<{ Body: { requestId: string } }>, reply: FastifyReply) =>
      write(request, reply, (userId) => missions.claimChest({ userId, requestId: request.body.requestId })),
  );

  fastify.post(
    '/game/flame/freezes',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: gameRateLimitConfig('freeze', 10, true) },
      schema: {
        description: 'Achète un gel de Flamme : 1 Meesh, 2 en réserve au plus (#9376). Idempotent par `requestId`.',
        tags: ['me', 'game'],
        summary: 'Buy a flame freeze',
        body: writeBody,
        response: { 200: okResponse, 401: errorResponseSchema, 409: refusalResponse, 429: errorResponseSchema, 500: errorResponseSchema },
      },
    },
    (request: FastifyRequest<{ Body: { requestId: string } }>, reply: FastifyReply) =>
      write(request, reply, (userId) => flame.buyFreeze({ userId, requestId: request.body.requestId })),
  );

  fastify.post(
    '/game/flame/relight',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: gameRateLimitConfig('relight', 10, true) },
      schema: {
        description: 'Rallume une Flamme éteinte depuis moins de 48 h : 3 Meeshes, une fois par mois (#9376). Idempotent.',
        tags: ['me', 'game'],
        summary: 'Relight the flame',
        body: writeBody,
        response: { 200: okResponse, 401: errorResponseSchema, 409: refusalResponse, 429: errorResponseSchema, 500: errorResponseSchema },
      },
    },
    (request: FastifyRequest<{ Body: { requestId: string } }>, reply: FastifyReply) =>
      write(request, reply, (userId) => flame.relight({ userId, requestId: request.body.requestId })),
  );

  fastify.post(
    '/game/flame/pause',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: gameRateLimitConfig('pause', 10, true) },
      schema: {
        description:
          'Annonce une veille de la Flamme de 1 à 7 jours, à partir de demain, une fois par trimestre civil (#17372) : la Flamme attend, sans grandir ni s’éteindre. Idempotent : la même veille rejouée le même jour rend `already-paused`.',
        tags: ['me', 'game'],
        summary: 'Pause the flame',
        body: pauseBody,
        response: { 200: okResponse, 401: errorResponseSchema, 409: refusalResponse, 429: errorResponseSchema, 500: errorResponseSchema },
      },
    },
    (request: FastifyRequest<{ Body: { requestId: string; days: number } }>, reply: FastifyReply) =>
      write(request, reply, (userId) => flame.pause({ userId, requestId: request.body.requestId, days: request.body.days })),
  );

  fastify.post(
    '/game/flame/goal',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: gameRateLimitConfig('goal', 10, true) },
      schema: {
        description:
          'Choisit l’objectif de Flamme (#20520, #17379) : 7, 14 ou 30 jours au premier jour d’une Flamme, la marche suivante une fois l’objectif atteint. Idempotent : le même objectif rechoisi à la même hauteur rend `already-chosen`.',
        tags: ['me', 'game'],
        summary: 'Choose the flame goal',
        body: goalBody,
        response: { 200: okResponse, 401: errorResponseSchema, 409: refusalResponse, 429: errorResponseSchema, 500: errorResponseSchema },
      },
    },
    (request: FastifyRequest<{ Body: { requestId: string; target: number } }>, reply: FastifyReply) =>
      write(request, reply, (userId) => flame.chooseGoal({ userId, requestId: request.body.requestId, target: request.body.target })),
  );

  fastify.post(
    '/game/guide/seen',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: gameRateLimitConfig('guide', 60, false) },
      schema: {
        description: 'Mémorise les clés de guide (étapes d’intégration, moments de Mee et Meo) déjà vues (#9378).',
        tags: ['me', 'game'],
        summary: 'Mark guide keys as seen',
        body: guideBody,
        response: { 200: okResponse, 401: errorResponseSchema, 409: refusalResponse, 429: errorResponseSchema, 500: errorResponseSchema },
      },
    },
    (request: FastifyRequest<{ Body: { requestId: string; keys: string[] } }>, reply: FastifyReply) =>
      write(request, reply, async (userId) => ({ guideSeen: await blocks.markGuideSeen(userId, request.body.keys) })),
  );

  // La vague 2 (ligues, duo, saison, vitrine, Prestige) : des routes NEUVES à côté de
  // celles-ci, qui partagent leur débit, leur enveloppe et leur exécuteur d'écriture.
  await fastify.register(meGameWave2Routes, {
    creditPoints,
    grantFreeze: (userId) => missions.grantFreeze(userId),
  });
  // Ce qu'un lien du jeu ouvre (#9947) : une saison n, une semaine de ligue — en lecture.
  await fastify.register(meGameArchiveRoutes);
  // Les moments photo et l'atmosphère des cadres (#10162) : une table de routes à part, `GAME_PHOTO_ROUTES`.
  await fastify.register(meGamePhotoRoutes, options.packIndex ? { packIndex: options.packIndex } : {});
  // Le défi de groupe de la semaine (#17380) : une table de routes à part, `GAME_GROUP_CHALLENGE_ROUTES`.
  await fastify.register(meGameGroupChallengeRoutes);
  // Le calendrier des saisons servi (#10016) : la base, ou la constante.
  await fastify.register(meGameSeasonCalendarRoutes);
}
