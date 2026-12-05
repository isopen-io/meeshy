/**
 * Les noms de « DISPO POUR UN APPEL » (#18743, TEL-07). Charges : `../call-availability.ts`.
 *
 * Audience : la room `user:<lecteur>`, lecteur par lecteur — jamais une room partagée. Aucun événement
 * montant : la personne pose par `PUT /me/call-availability` et éteint par `DELETE /me/call-availability`.
 *
 * Émis par `services/gateway/src/services/callAvailability/callAvailabilityRelay.ts`.
 */

export const CALL_AVAILABILITY_SERVER_EVENTS = {
  /** À un lecteur autorisé : le statut de l'émetteur (il remplace le précédent), et l'annonce SyncPill quand il est en conversation avec lui. */
  CALL_AVAILABILITY_UPDATED: 'call-availability:updated',
  /** À un lecteur : le statut ne lui est plus servi (éteint à la main, accès retiré) — il disparaît. */
  CALL_AVAILABILITY_CLEARED: 'call-availability:cleared',
} as const;
