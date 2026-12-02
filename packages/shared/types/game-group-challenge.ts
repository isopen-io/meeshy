/**
 * LE CONTRAT DU DÉFI DE GROUPE (#21062, tranche 2 de #17380) — la loi est dans
 * `utils/game/group-challenge.ts` ; ici, les adresses, le code de refus et les charges.
 *
 * Une table À PART, comme `GAME_PHOTO_ROUTES` : `GameRoutesTests.swift` compte les entrées de `GAME_ROUTES`, et
 * les miroirs Swift et Kotlin comparent `GAME_ERROR_CODES` à leur énumération — y ajouter ce défi ferait rougir
 * deux clients qui ne le lisent pas encore.
 *
 * Ce qui se sert ne nomme ni ne date personne : la semaine du groupe, les défis proposés, celui qui a été choisi —
 * jamais QUI l'a choisi, ni quand.
 */

import { z } from 'zod';

import { dayKey, enumOf, nonNegativeInt, writeRequest } from './game-schema-kit.js';

export const GAME_GROUP_CHALLENGE_ROUTES = {
  /** La semaine du défi d'une conversation de groupe : proposés et choisi. GET. */
  week: '/me/game/group-challenges/:conversationId',
  /** Choisir un des défis proposés, une fois par semaine et par groupe. POST. */
  choose: '/me/game/group-challenges/:conversationId/choose',
} as const;

export const GAME_GROUP_CHALLENGE_ROUTE_METHODS = { week: 'GET', choose: 'POST' } as const satisfies Record<
  keyof typeof GAME_GROUP_CHALLENGE_ROUTES,
  'GET' | 'POST'
>;

const withConversation = (path: string, conversationId: string): string =>
  path.replace(':conversationId', encodeURIComponent(conversationId));

export const gameGroupChallengeWeekPath = (conversationId: string): string =>
  withConversation(GAME_GROUP_CHALLENGE_ROUTES.week, conversationId);
export const gameGroupChallengeChoosePath = (conversationId: string): string =>
  withConversation(GAME_GROUP_CHALLENGE_ROUTES.choose, conversationId);

export const GAME_GROUP_CHALLENGE_ERROR_CODES = {
  /**
   * Le choix refusé, avec sa raison (`details.reason`) : `not-member` (aussi pour une conversation inconnue :
   * rien ne dit qu'elle existe), `not-a-group`, `already-chosen`, `not-offered`.
   */
  notAllowed: 'GROUP_CHALLENGE_NOT_ALLOWED',
} as const;

export type GameGroupChallengeErrorCode = (typeof GAME_GROUP_CHALLENGE_ERROR_CODES)[keyof typeof GAME_GROUP_CHALLENGE_ERROR_CODES];

export const GROUP_CHALLENGE_REFUSALS = ['not-member', 'not-a-group', 'already-chosen', 'not-offered'] as const;

/** Un défi tel qu'il se sert : sa clé, la part de chacun et la cible commune du groupe. */
export const groupChallengeOfferSchema = z.object({
  key: z.string().min(1),
  partTarget: nonNegativeInt,
  commonTarget: nonNegativeInt,
});

/**
 * L'avancée du défi retenu (#21145) : le total du groupe, MA part — chacune plafonnée à ce qu'on demande à
 * chacun —, la cible commune, fini ou non, et le signe que reçoit chaque contributeur d'un défi fini. Ni part
 * d'autrui, ni classement, ni heure.
 */
export const groupChallengeProgressSchema = z.object({
  total: nonNegativeInt,
  mine: nonNegativeInt,
  commonTarget: nonNegativeInt,
  done: z.boolean(),
  sign: z.boolean(),
});

export const groupChallengeWeekResponseSchema = z.object({
  /** La semaine du groupe, la même pour tous ses membres (`AAAA-MM-JJ`, le lundi). */
  weekKey: dayKey,
  /** Un groupe d'au moins trois membres actifs : sinon, rien n'est proposé. */
  eligible: z.boolean(),
  proposals: z.array(groupChallengeOfferSchema),
  chosen: groupChallengeOfferSchema.nullable(),
  /** `null` sans défi retenu ; absente d'une passerelle d'avant #21145. */
  progress: groupChallengeProgressSchema.nullable().optional(),
});

export const groupChallengeChooseRequestSchema = writeRequest.extend({
  templateKey: z.string().min(1).max(64),
});

export const groupChallengeRefusalSchema = enumOf(GROUP_CHALLENGE_REFUSALS);

/**
 * La charge de `group-challenge:progressed` (#21222) : le défi de la semaine vient d'avancer dans cette conversation.
 * Une invalidation pure, émise dans la room de la conversation : le client relit la semaine par
 * `GAME_GROUP_CHALLENGE_ROUTES.week`, qui sert SA part. Ni identité, ni part, ni heure.
 */
export const groupChallengeProgressedEventSchema = z.object({
  conversationId: z.string().min(1),
  weekKey: dayKey,
});

export type GroupChallengeProgressedEventData = z.infer<typeof groupChallengeProgressedEventSchema>;

export type GroupChallengeOffer = z.infer<typeof groupChallengeOfferSchema>;
export type GroupChallengeProgressPayload = z.infer<typeof groupChallengeProgressSchema>;
export type GroupChallengeWeekResponse = z.infer<typeof groupChallengeWeekResponseSchema>;
export type GroupChallengeChooseRequest = z.infer<typeof groupChallengeChooseRequestSchema>;
