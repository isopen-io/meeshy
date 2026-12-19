/**
 * Les noms du MALAISE DÉCLARÉ (#18749, SAN-02). Charges : `../unwell.ts`.
 *
 * Audience : la room `user:<lecteur>`, lecteur par lecteur — jamais une room partagée. Aucun
 * événement montant : la personne déclare par `POST /me/health/unwell` et lève par `DELETE /me/health/unwell`.
 *
 * Émis par `services/gateway/src/services/unwell/unwellRelay.ts`.
 */

export const UNWELL_SERVER_EVENTS = {
  /** À un Sang autorisé : l'état de l'émetteur (il remplace le précédent), et l'annonce SyncPill quand il est en conversation avec lui. */
  UNWELL_DECLARED: 'unwell:declared',
  /** À un Sang : l'état ne lui est plus servi (« Ça va mieux », accord ou accès retiré) — il disparaît. */
  UNWELL_CLEARED: 'unwell:cleared',
} as const;
