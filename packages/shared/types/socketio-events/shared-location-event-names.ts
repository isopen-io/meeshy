/**
 * Les noms du PARTAGE TEMPORAIRE DE POSITION à des personnes (#14109, #16980) — une
 * PARTIE de `SERVER_EVENTS` et de `CLIENT_EVENTS` (`event-names.ts`), qui les
 * répandent. Charges : `../shared-location.ts`. Le partage DANS une conversation garde
 * `location:live-*`.
 *
 * Audience : la room `user:<destinataire>`, destinataire par destinataire, chacun avec
 * SA projection — jamais une room partagée.
 */

export const SHARED_LOCATION_CLIENT_EVENTS = {
  /** Destinataires, précisions, durée et première position ; l'accusé rend le terme. */
  SHARED_LOCATION_START: 'location:share-start',
  /** Une nouvelle position du partage en cours. */
  SHARED_LOCATION_UPDATE: 'location:share-update',
  /** L'émetteur arrête son partage. */
  SHARED_LOCATION_STOP: 'location:share-stop',
} as const;

export const SHARED_LOCATION_SERVER_EVENTS = {
  /** À un destinataire : la position d'un lien, à SA précision. */
  SHARED_LOCATION_CHANGED: 'location:share-changed',
  /** À un destinataire : le partage est arrêté, ou ne lui est plus servi. */
  SHARED_LOCATION_ENDED: 'location:share-ended',
  /**
   * À un lecteur : tout ce qu'il connaît de la position d'un émetteur jusqu'à `at` s'oublie —
   * partage en direct, dernière position d'un partage arrêté, réponse « Tu es où ? » (#24979).
   * Part à l'entrée en fantôme, au blocage et à la baisse de cercle, AVANT tout nouveau service.
   */
  SHARED_LOCATION_FORGOTTEN: 'location:share-forgotten',
  /**
   * À TOUS les appareils de l'émetteur (sa room `user:<id>`), sans charge : son partage a
   * changé (démarré, remplacé, arrêté). Chaque appareil relit alors `GET /relations/locations/mine`
   * et se recale : un retrait fait sur un appareil vaut pour les autres (#18389).
   */
  SHARED_LOCATION_OWN_CHANGED: 'location:share-own-changed',
  /** À l'émetteur seul : un destinataire demande de prolonger ou de refaire le partage (#19204), sans coordonnée. */
  SHARED_LOCATION_REQUESTED: 'location:share-requested',
  /** À chacun de deux Sangs consentants proches l'un de l'autre : « X est près de toi », sans coordonnée (#13937). */
  BLOOD_PROXIMITY: 'location:blood-proximity',
  /**
   * À chaque compte qui pourrait lire l'historique d'un Sang : sa position continue a bougé, sans
   * coordonnée — le client relit la carte (#19400).
   */
  BLOOD_MOVED: 'location:blood-moved',
} as const;
