/**
 * Les noms du SOMMEIL (#18740 TEL-04, #14160 SAN-03). Charges : `../sleep.ts`.
 *
 * Audience : la room `user:<lecteur>`, lecteur par lecteur — jamais une room partagée. Aucun
 * événement montant : l'appareil rapporte par `POST /me/device/sleep` et `POST /me/health/sleep`.
 *
 * Émis par `services/gateway/src/services/sleep/sleepRelay.ts`.
 */

export const SLEEP_SERVER_EVENTS = {
  /** À un lecteur autorisé : SA projection du sommeil de l'émetteur (elle remplace la précédente), et l'annonce du réveil quand il est en conversation avec lui. */
  SLEEP_UPDATED: 'sleep:updated',
  /** À un lecteur : le sommeil ne lui est plus servi — l'état disparaît. */
  SLEEP_CLEARED: 'sleep:cleared',
} as const;
