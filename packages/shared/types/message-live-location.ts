/**
 * La carte d'un partage de position EN DIRECT dans le fil (#24830).
 *
 * Un partage en direct (`location:live-start`) laisse un message de lieu dont
 * `metadata.location` est le point de départ, et `metadata.liveLocation` dit
 * jusqu'à quand cette carte suit son expéditeur. Le serveur écrit seul les
 * deux dates, depuis sa propre horloge ; le client ne déclare que la durée.
 *
 * Rétrocompatibilité (#9223) : un client qui ignore ce bloc rend une carte de
 * lieu ordinaire, figée sur le point de départ.
 *
 * Chiffrement : jamais en bout en bout — le lieu y est retenu, la carte avec
 * lui (#12526). La position en direct chiffrée est #24660.
 *
 * @see schema.prisma — `Message.metadata Json?`
 */
export const MESSAGE_LIVE_LOCATION_MAX_MINUTES = 480;

/**
 * La sorte du lieu qu'un message porte, dite par `message:new` à côté de `location` (#26614) : il ne sert pas
 * `metadata`, donc pas la fiche ci-dessous. Absente : aucun lieu, ou une passerelle qui ne la dit pas encore.
 */
export type MessageLocationKind = 'fixed' | 'live';

export type MessageLiveLocation = {
  /** Durée du partage, en minutes entières, 1…480. */
  readonly durationMinutes: number;
  /** Début du partage, horloge serveur, ISO 8601. */
  readonly startedAt: string;
  /** Fin du partage, horloge serveur, ISO 8601 — `startedAt + durationMinutes`. */
  readonly expiresAt: string;
};
