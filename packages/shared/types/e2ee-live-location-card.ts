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

/**
 * Seize octets aléatoires en base64url CANONIQUE sans remplissage : l'identifiant d'un partage, que la passerelle ne
 * voit pas. Le 22e caractère ne porte que deux bits utiles (`A`, `Q`, `g`, `w`) : une chaîne non canonique (`…Aa`) se
 * décode en les mêmes octets que `…AQ`, et deux plateformes qui rangent l'une la chaîne, l'autre les octets,
 * couperaient deux partages différents sur un même arrêt.
 */
export const E2EE_LIVE_LOCATION_SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{21}[AQgw]$/;

/** L'écart toléré entre deux instants de la même horloge (l'expéditeur) qui ne sont pas lus au même moment. */
export const E2EE_LIVE_LOCATION_CLOCK_TOLERANCE_MS = 60_000;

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

/**
 * La carte annonce une durée, et sa fin doit la tenir : `expiresAt` suit l'instant d'envoi du message (`sentAt`, même
 * horloge) d'au plus la durée annoncée, à la tolérance près. Sans ce lien, une carte « 1 h » resterait en direct pour
 * toujours.
 */
export const e2eeLiveLocationCardFitsSentAt = (card: E2EELiveLocationCard, sentAt: number): boolean =>
  card.expiresAt > sentAt && card.expiresAt - sentAt <= card.durationMinutes * 60_000 + E2EE_LIVE_LOCATION_CLOCK_TOLERANCE_MS;

/** La lecture tolérante : une carte hors contrat, ou dont la fin ne tient pas sa durée, tombe ; le message reste. */
export const sealedLiveLocationOf = (value: unknown, sentAt: number): SealedLiveLocationFields => {
  const card = e2eeLiveLocationCardSchema.safeParse(value);
  return card.success && e2eeLiveLocationCardFitsSentAt(card.data, sentAt) ? { liveLocation: card.data } : {};
};
