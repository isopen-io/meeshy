import { z } from 'zod';
import { friendGameCompactSchema } from './game-v2.js';
import { FRIEND_REQUEST_REMIND_EXHAUSTED, FRIEND_REQUEST_REMIND_TOO_SOON } from '../utils/friend-request-remind.js';

/**
 * LA VUE AMIS v3 SUR LE FIL (#22743) — ce que la famille `/api/v1/directory/friend-requests` sert EN PLUS d'une
 * demande, pour la relance (O1, S1) et pour la liste d'amis (L, M, S2). UNE forme pour la passerelle, le web, iOS
 * et Android. Tout y est ADDITIF : une clé absente se lit « non servi », jamais « zéro » ni « non ».
 *
 * La règle de la relance vit dans `utils/friend-request-remind` ; le classement des amis dans `utils/friends-order`.
 */

const isoInstant = z.iso.datetime();

/**
 * La relance, telle qu'une demande la porte — posée sur une demande EN ATTENTE seulement :
 *
 * - l'ÉMETTEUR lit les trois clés (une demande refusée, qu'il lit « en attente », les porte aussi) ;
 * - le DESTINATAIRE lit `remindedAt` seul : la date à laquelle la demande remonte dans « À répondre »
 *   (`friendRequestSurfacedAt`).
 */
export const friendRequestRemindFieldsSchema = z.object({
  /** La dernière relance ; `null` : jamais relancée. */
  remindedAt: isoInstant.nullable().optional(),
  /** Les relances déjà faites (0 à `FRIEND_REQUEST_MAX_REMINDS`) — à l'émetteur seulement. */
  remindCount: z.number().int().min(0).optional(),
  /** Quand la relance redevient possible (déjà passée : elle l'est) ; `null` : le plafond est atteint — à l'émetteur seulement. */
  nextRemindAt: isoInstant.nullable().optional(),
});

/**
 * Ce que la liste d'amis pose sur L'AMI du lecteur — l'autre partie (`sender` ou `receiver`) d'une demande
 * ACCEPTÉE :
 *
 * - `friendsSince` : depuis quand ils sont amis (la plus ancienne acceptation de la paire) — toujours servi ;
 * - `game` : son jeu compact, sur `include=game` seulement, et seulement si son rang s'ouvre à ce lecteur (la
 *   règle de `GET /users/:userId/game`). Absent sinon : on n'affiche rien, on ne devine rien.
 */
export const friendListPartyExtrasSchema = z.object({
  friendsSince: isoInstant.optional(),
  game: friendGameCompactSchema.optional(),
});

/** Les compléments de `GET /directory/friend-requests?include=…`, séparés par des virgules. Un mot inconnu est ignoré. */
export const FRIEND_REQUESTS_INCLUDES = ['game'] as const;

/**
 * Le refus d'une relance (HTTP 409) : l'enveloppe d'erreur, et `nextRemindAt` à sa RACINE — la date à laquelle le
 * geste redevient possible sous `FRIEND_REQUEST_REMIND_TOO_SOON`, `null` sous `FRIEND_REQUEST_REMIND_EXHAUSTED`.
 */
export const friendRequestRemindRefusalResponseSchema = z.discriminatedUnion('code', [
  z.object({ success: z.literal(false), code: z.literal(FRIEND_REQUEST_REMIND_TOO_SOON), nextRemindAt: isoInstant }),
  z.object({ success: z.literal(false), code: z.literal(FRIEND_REQUEST_REMIND_EXHAUSTED), nextRemindAt: z.null() }),
]);

export type FriendRequestRemindFields = z.infer<typeof friendRequestRemindFieldsSchema>;
export type FriendListPartyExtras = z.infer<typeof friendListPartyExtrasSchema>;
export type FriendRequestsInclude = (typeof FRIEND_REQUESTS_INCLUDES)[number];
export type FriendRequestRemindRefusalResponse = z.infer<typeof friendRequestRemindRefusalResponseSchema>;
