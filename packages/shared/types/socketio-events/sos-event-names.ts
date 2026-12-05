/**
 * Les noms du SOS (#14148, SEC-01) et de son accusé (#21115, VIE-02). Charges : `../sos.ts`.
 *
 * Audience : la room `user:<lecteur>`, lecteur par lecteur — jamais une room partagée. Aucun
 * événement montant : la personne déclenche, accuse et termine par REST (`/me/sos`, `/relations/:id/sos/ack`).
 *
 * Émis par `services/gateway/src/services/sos/sosRelay.ts`.
 */

export const SOS_SERVER_EVENTS = {
  /** À un Sang, ou à un Proche désigné en escalade : un SOS vient de partir (ou vous est servi au retour). */
  SOS_STARTED: 'sos:started',
  /** À chaque lecteur servi : la position, la batterie ou les comptes d'accusés ont changé. */
  SOS_UPDATED: 'sos:updated',
  /** À chaque lecteur servi : la personne a terminé, le SOS a expiré, ou il ne vous est plus servi. */
  SOS_ENDED: 'sos:ended',
  /** À la personne en SOS (`user:<elle>`) : un proche a vu, ou arrive. */
  SOS_ACK_RECEIVED: 'sos:ack-received',
  /** À la personne en SOS : personne n'a répondu, l'app propose le numéro d'urgence du pays. */
  SOS_EMERGENCY_NUMBER_DUE: 'sos:emergency-number-due',
} as const;
