/**
 * Les noms de l'HEURE LOCALE (#18739, TEL-03). Charges : `../local-time.ts`.
 *
 * Audience : la room `user:<lecteur>`, lecteur par lecteur — jamais une room partagée. Aucun
 * événement montant : l'appareil rapporte par `PUT /me/device/time-zone`.
 *
 * Émis par `services/gateway/src/services/localTime/localTimeRelay.ts`.
 */

export const LOCAL_TIME_SERVER_EVENTS = {
  /** À un lecteur autorisé : le fuseau de l'émetteur, et l'annonce d'un changement quand il est en conversation avec lui. */
  LOCAL_TIME_UPDATED: 'local-time:updated',
  /** À un lecteur : le fuseau ne lui est plus servi — l'heure disparaît. */
  LOCAL_TIME_CLEARED: 'local-time:cleared',
} as const;
