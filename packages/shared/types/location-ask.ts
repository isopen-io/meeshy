/**
 * « TU ES OÙ ? » — demander sa position à un ami, en lui envoyant la sienne (#23174, #23175).
 * Spec : `docs/superpowers/specs/2026-12-10-tu-es-ou-demander-sa-position-design.md`.
 *
 * Modèle : « Tu as la charge ? » (`./battery.ts`). Le demandeur est NOMMÉ et peut joindre sa
 * position exacte (`own`) ; le sollicité répond OUI (sa position exacte part, une fois) ou NON
 * (rien ne part). Fermer ou laisser expirer n'envoie rien.
 *
 * 1. `location:ask` {@link LocationAskPayload} → accusé {@link LocationAskAck} ;
 *    jumeau REST : `POST /api/v1/relations/:userId/location/ask` `{ own? }` ;
 * 2. `location:asked` {@link LocationAskedEventData} dans `user:<sollicité>` ;
 * 3. `location:ask-answer` {@link LocationAskAnswerPayload} → accusé {@link LocationAskAnswerAck} ;
 *    jumeau REST : `POST /api/v1/relations/location/asks/:askId/answer` `{ answer, position? }` ;
 * 4. `location:ask-answered` {@link LocationAskAnsweredEventData} dans `user:<demandeur>`.
 *
 * Les schémas MONTANTS sont stricts ; les DESCENDANTS tolèrent un champ inconnu, pour qu'un
 * client plus ancien que le serveur ne casse pas (production rétrocompatible, #9223).
 */
import { z } from 'zod';

import { PersonProfileDecorSchema } from './profile-decor.js';
import type { SharedLocationErrorCode } from './shared-location-constants.js';

/** La notification qui sollicite (catégorie à boutons Oui / Non), et celle qui rend la réponse au demandeur. */
export const LOCATION_ASK_NOTIFICATION_TYPE = 'location_ask' as const;
export const LOCATION_ASK_ANSWERED_NOTIFICATION_TYPE = 'location_ask_answered' as const;
export const LOCATION_ASK_NOTIFICATION_CATEGORY = 'MEESHY_LOCATION_ASK' as const;

/** Une demande par paire toutes les 30 minutes : on demande, on ne harcèle pas. */
export const LOCATION_ASK_WINDOW_MINUTES = 30;

/** Une demande vit 15 minutes, puis répondre rend `LOCATION_ASK_GONE`. */
export const LOCATION_ASK_TTL_SECONDS = 15 * 60;
export const LOCATION_ASK_ANSWERS = ['yes', 'no'] as const;
export type LocationAskAnswer = (typeof LOCATION_ASK_ANSWERS)[number];

/** Expirée, déjà répondue, ou pas la mienne : rien à rejouer. */
export const LOCATION_ASK_GONE = 'LOCATION_ASK_GONE' as const;
export type LocationAskErrorCode = SharedLocationErrorCode | typeof LOCATION_ASK_GONE;

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
const askId = z.string().regex(/^[0-9a-f]{32}$/i);
const instant = z.iso.datetime({ offset: true });

/** Une position exacte, datée : la forme de `sharedLocationPositionSchema`, plus `measuredAt`. */
export const locationAskPositionSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().nonnegative().max(100_000).optional(),
    measuredAt: instant,
  })
  .strict();
export type LocationAskPosition = z.infer<typeof locationAskPositionSchema>;

const servedPosition = z.object({
  latitude: z.number(),
  longitude: z.number(),
  accuracy: z.number().optional(),
  measuredAt: instant,
});
export type LocationAskServedPosition = z.infer<typeof servedPosition>;

export const locationAskPayloadSchema = z
  .object({ userId: objectId, own: locationAskPositionSchema.optional() })
  .strict();
export type LocationAskPayload = z.infer<typeof locationAskPayloadSchema>;

/** `yes` EXIGE une position ; `no` n'en porte jamais. */
export const locationAskAnswerPayloadSchema = z.discriminatedUnion('answer', [
  z.object({ askId, answer: z.literal('yes'), position: locationAskPositionSchema }).strict(),
  z.object({ askId, answer: z.literal('no') }).strict(),
]);
export type LocationAskAnswerPayload = z.infer<typeof locationAskAnswerPayloadSchema>;

export const locationAskerSchema = z.object({
  id: objectId,
  username: z.string(),
  displayName: z.string().nullable(),
  avatar: z.string().nullable(),
  /** Le contour équipé, absent sans contour (charge additive, #23237) : un ancien client l'ignore. */
  profileDecor: z.optional(PersonProfileDecorSchema),
});
export type LocationAsker = z.infer<typeof locationAskerSchema>;

/** Au sollicité : X demande où tu es. `askerPosition` est nul quand X n'a rien joint. */
export const locationAskedEventDataSchema = z.object({
  askId,
  askedAt: instant,
  asker: locationAskerSchema,
  askerPosition: servedPosition.nullable(),
});
export type LocationAskedEventData = z.infer<typeof locationAskedEventDataSchema>;

/** Au demandeur : la réponse, et la position du sollicité s'il a dit Oui (nulle sinon). */
export const locationAskAnsweredEventDataSchema = z.object({
  askId,
  userId: objectId,
  answer: z.enum(LOCATION_ASK_ANSWERS),
  position: servedPosition.nullable().optional(),
  answeredAt: instant,
});
export type LocationAskAnsweredEventData = {
  readonly askId: string;
  readonly userId: string;
  readonly answer: LocationAskAnswer;
  readonly position?: LocationAskServedPosition | null;
  readonly answeredAt: string;
};

/** L'accusé de la demande. La même réponse part quand le sollicité a retiré sa position : pas d'oracle. */
export type LocationAskAck =
  | { readonly success: true; readonly data: { readonly askId: string; readonly askedAt: string } }
  | { readonly success: false; readonly error: string; readonly code: LocationAskErrorCode };

export type LocationAskAnswerAck =
  | { readonly success: true; readonly data: { readonly answeredAt: string } }
  | { readonly success: false; readonly error: string; readonly code: LocationAskErrorCode };

/**
 * `known[]` de `GET /relations/locations?include=known` : la dernière position qu'une personne m'a
 * laissée (sa réponse « Oui », ou la position jointe à sa demande), figée, datée (`at`), sans TTL —
 * jusqu'à sa prochaine réponse. Jamais servie hors de la loi de la paire ni en fantôme.
 */
export type LocationKnownItem = {
  readonly userId: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracy?: number;
  readonly at: string;
};
