/**
 * UN APPEL QUE QUELQU'UN A DÉCROCHÉ N'EST MANQUÉ PAR PERSONNE (#23539).
 *
 * `CallSession.answeredAt` n'est posé qu'à la réponse SDP (`updateCallStatus`
 * → `active`), donc toute fin émise AVANT elle est « pré-réponse » — et
 * `endCall` rangeait TOUTE fin pré-réponse sans raison explicite en
 * `CallStatus.missed`. Or `call:join` n'est émis par aucun client à la
 * SONNERIE : le web l'émet depuis `accept()` et depuis la jointure d'un appel
 * en cours (`apps/web/src/lib/calls/engine.ts`), iOS depuis son décroché. La
 * LIGNE `CallParticipant` d'un appelé est donc la preuve qu'il a DÉCROCHÉ,
 * pas qu'il a été sonné.
 *
 * Conséquence mesurée du classement d'avant : un appelé qui décroche puis
 * raccroche avant la réponse SDP — ce que fait iOS quand `endCall()` est
 * appelé en `.connecting` — produisait une bulle « Appel audio manqué » chez
 * LES DEUX parties et un `call:ended {reason: 'missed'}` chez l'appelant,
 * pour un appel que quelqu'un avait bel et bien pris. Android s'en protégeait
 * en envoyant `reason: 'rejected'` dans cette fenêtre (#23503), d'où une
 * divergence de plateforme pour un même geste.
 *
 * LA RAISON DIT POURQUOI, LE SERVEUR NE DÉCIDE QUE DU MANQUE. Un refus
 * EXPLICITE (`reason: 'rejected'`, les boutons Refuser des trois plateformes)
 * garde donc son statut `rejected` : cette loi ne gouverne que la fin SANS
 * raison, celle dont le serveur doit deviner le sens.
 *
 * Trois bornes, et chacune protège quelque chose de précis :
 *
 * - **L'INITIATEUR est exclu.** Sa ligne existe depuis `initiateCall`, donc
 *   elle ne prouve aucun décroché ; et son annulation pendant la sonnerie
 *   DOIT rester `missed` — c'est elle que le résumé rend « Appel annulé » par
 *   `endedByInitiator`, et c'est elle qui déclenche l'« appel manqué » de
 *   l'appelé.
 * - **Seul le TÊTE-À-TÊTE est visé.** Dans un appel de groupe, `missed` est
 *   ce qui porte l'« appel manqué » des invités qui n'ont jamais répondu
 *   (`handleMissedCall`, gaté sur ce statut exact) : y rendre `ended` pour le
 *   décroché d'UN appelé priverait TOUS les autres de leur notification.
 * - **La ligne doit être VIVANTE** (`leftAt` nul). Une ligne déjà quittée ne
 *   dit pas que l'émetteur tient l'appel maintenant.
 *
 * Ce que cette loi NE ferme PAS, et qui a sa propre issue : la symétrie —
 * l'initiateur qui annule APRÈS que l'appelé a décroché laisse encore
 * « manqué » à un appelé qui avait pris l'appel.
 */
export type PreAnswerPickupInput = {
  /** L'émetteur de la fin tient-il une ligne `CallParticipant` VIVANTE ? */
  readonly reporterHoldsLiveRow: boolean;
  /** L'émetteur est-il l'initiateur de l'appel (sa ligne naît avec l'appel) ? */
  readonly reporterIsInitiator: boolean;
  /** Tête-à-tête : un seul appelé, donc personne d'autre à prévenir. */
  readonly isDirectCall: boolean;
};

/**
 * Vrai quand une fin pré-réponse PROUVE que l'appel a été décroché — auquel
 * cas il se termine (`ended`, durée nulle) au lieu d'être manqué.
 */
export const preAnswerEndProvesPickup = (input: PreAnswerPickupInput): boolean =>
  input.isDirectCall && !input.reporterIsInitiator && input.reporterHoldsLiveRow;
