/**
 * LA CARTE D'UNE POSITION EN DIRECT CHIFFRÉE (#24660, lot 1).
 *
 * Dans une conversation `e2ee`, la carte du fil est un MESSAGE scellé : son
 * contenu porte `liveLocation`, et `text` sert de repli à un lecteur antérieur
 * (« 📍 Position en direct · 1 h »). La carte ne porte AUCUNE coordonnée : elle
 * part à tous les membres, et les points du partage, eux, voyagent en signaux
 * transitoires (`e2ee-live-location.ts`) que la passerelle ne range pas.
 *
 * Lecture TOLÉRANTE, comme le sticker (#23431) : une carte hors contrat tombe et
 * le message se lit par son texte. Le type extérieur du message reste `text`, et
 * la passerelle n'écrit pas `metadata.liveLocation` (#24830, clair seulement).
 */
import { z } from 'zod';

import { MESSAGE_LIVE_LOCATION_MAX_MINUTES } from './message-live-location.js';

/** Seize octets aléatoires en base64url sans remplissage : l'identifiant d'un partage, que la passerelle ne voit pas. */
export const E2EE_LIVE_LOCATION_SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export const e2eeLiveLocationShareIdSchema = z.string().regex(E2EE_LIVE_LOCATION_SHARE_ID_PATTERN);

/** La carte, copiée champ par champ : une clé étrangère reste dehors. */
export const e2eeLiveLocationCardSchema = z.object({
  shareId: e2eeLiveLocationShareIdSchema,
  durationMinutes: z.number().int().min(1).max(MESSAGE_LIVE_LOCATION_MAX_MINUTES),
  /** La fin du partage, horloge de l'expéditeur, en millisecondes depuis 1970. */
  expiresAt: z.number().int().min(0),
});

export type E2EELiveLocationCard = Readonly<z.infer<typeof e2eeLiveLocationCardSchema>>;

export type SealedLiveLocationFields = {
  /** La carte en direct, DANS le chiffré ; jamais une coordonnée. */
  readonly liveLocation?: E2EELiveLocationCard;
};

/** La lecture tolérante : une carte hors contrat tombe, le message reste. */
export const sealedLiveLocationOf = (value: unknown): SealedLiveLocationFields => {
  const card = e2eeLiveLocationCardSchema.safeParse(value);
  return card.success ? { liveLocation: card.data } : {};
};
