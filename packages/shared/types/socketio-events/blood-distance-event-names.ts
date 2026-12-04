/**
 * Les noms de la DISTANCE D'UN SANG (#18752, PRX-01). Charges : `../blood-distance.ts`.
 *
 * Audience : la room `user:<lecteur>`, lecteur par lecteur — jamais une room partagée. Aucun
 * événement montant : la distance se recalcule quand une position du Sang est rangée
 * (`POST /me/location/blood`).
 *
 * Émis par `services/gateway/src/services/bloodDistance/bloodDistanceRelay.ts`.
 */

export const BLOOD_DISTANCE_SERVER_EVENTS = {
  /** À un lecteur autorisé : SA distance arrondie à l'autre (elle remplace la précédente). */
  BLOOD_DISTANCE_UPDATED: 'blood-distance:updated',
  /** À un lecteur : la distance ne lui est plus servie — elle disparaît. */
  BLOOD_DISTANCE_CLEARED: 'blood-distance:cleared',
} as const;
