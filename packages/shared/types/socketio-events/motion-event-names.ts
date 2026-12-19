/**
 * Les noms du MODE DE DÉPLACEMENT (#18742 TEL-06 ; ACT-02 #18754 en est une présentation côté clients).
 * Charges : `../motion.ts`.
 *
 * Audience : la room `user:<lecteur>`, lecteur par lecteur — jamais une room partagée. Aucun
 * événement montant : l'appareil rapporte par `POST /me/device/motion`.
 *
 * Émis par `services/gateway/src/services/motion/motionRelay.ts`.
 */

export const MOTION_SERVER_EVENTS = {
  /** À un Sang autorisé : SA projection du mode de déplacement de l'émetteur (elle remplace la précédente). */
  MOTION_UPDATED: 'motion:updated',
  /** À un lecteur : le mode ne lui est plus servi — l'état disparaît. */
  MOTION_CLEARED: 'motion:cleared',
} as const;
