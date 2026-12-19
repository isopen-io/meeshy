/**
 * Les noms de MES PAS DU JOUR (#18750, SAN-04). Charges : `../activity.ts`.
 *
 * Audience : la room `user:<lecteur>`, lecteur par lecteur — jamais une room partagée. Aucun
 * événement montant : l'appareil rapporte par `POST /me/device/activity`. Distincts de
 * l'inactivité (`inactivity:*`, TEL-02), qui est une alerte.
 *
 * Émis par `services/gateway/src/services/activity/activityRelay.ts`.
 */

export const ACTIVITY_SERVER_EVENTS = {
  /** À un Sang autorisé : les pas du jour de l'émetteur (ils remplacent les précédents), seulement quand la valeur arrondie change. */
  ACTIVITY_UPDATED: 'activity:updated',
  /** À un Sang : l'état ne lui est plus servi (accord ou accès retiré) — il disparaît. */
  ACTIVITY_CLEARED: 'activity:cleared',
} as const;
