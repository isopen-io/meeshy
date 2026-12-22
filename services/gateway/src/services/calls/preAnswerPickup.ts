import { CallEndReason } from '@meeshy/shared/prisma/client';

/**
 * UN APPEL QUE QUELQU'UN A DÉCROCHÉ N'EST MANQUÉ PAR PERSONNE (#23539).
 *
 * `CallSession.answeredAt` n'est posé qu'à la réponse SDP (`updateCallStatus`
 * → `active`), donc toute fin émise AVANT elle est « pré-réponse » — et
 * `endCall` rangeait TOUTE fin pré-réponse sans raison explicite en
 * `CallStatus.missed`. La LIGNE `CallParticipant` d'un appelé est la preuve
 * qu'il a DÉCROCHÉ… tant que son client ne rejoint pas la room dès la
 * SONNERIE : c'est ce que fait iOS (`CallIncomingRing.swift`), et Android et
 * le web vont le faire. Un tel client le DÉCLARE (`call:join` `onRing`, ligne
 * `ringJoinedAt`, #24453) : sa ligne ne prouve alors rien tant qu'il n'a pas
 * rejoint sans marqueur ou répondu en SDP (`reporterIsRingJoinOnly`). Un client
 * sans marqueur garde le sens d'avant : la ligne prouve le décroché.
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
 * QUI LIT CETTE LOI (#23556) : `endCall` et la branche principale de
 * `leaveCall`, par `preAnswerEndOutcome`. Trois fins gardent `missed` faute
 * de preuve, et c'est délibéré : la branche idempotente de `leaveCall` (le
 * partant n'a plus de ligne vivante), `forceEndOrphanedCallSession` et le
 * ramasseur de `CallCleanupService` (ni rapporteur, ni ligne). Témoins :
 * `CallService.leavePreAnswerPickup-23556.test.ts`.
 *
 * Ce que cette loi NE ferme PAS, et qui a sa propre issue : la symétrie —
 * l'initiateur qui annule APRÈS que l'appelé a décroché laisse encore
 * « manqué » à un appelé qui avait pris l'appel.
 */
export type PreAnswerPickupInput = {
  /** L'émetteur de la fin tient-il une ligne `CallParticipant` VIVANTE ? */
  readonly reporterHoldsLiveRow: boolean;
  /**
   * La ligne est une SONNERIE seule (#24453) : l'appelé a rejoint avec le
   * marqueur `onRing` et n'a ni rejoint sans marqueur ni répondu en SDP.
   * Absent = faux : sens d'avant, ancien client inchangé (#9223).
   */
  readonly reporterIsRingJoinOnly?: boolean;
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
  reporterIsLiveDirectCallee(input) && input.reporterIsRingJoinOnly !== true;

/** Les trois bornes de la loi (tête-à-tête, non-initiateur, ligne vivante), écrites une fois pour ses deux lectures. */
const reporterIsLiveDirectCallee = (input: PreAnswerPickupInput): boolean =>
  input.isDirectCall && !input.reporterIsInitiator && input.reporterHoldsLiveRow;

/**
 * LA FIN PRÉ-RÉPONSE, DÉCIDÉE UNE FOIS POUR LES DEUX VERBES (#23559).
 *
 * #23539 a posé la loi du décroché sur `endCall` SEUL. `leaveCall` portait deux
 * écarts, et aucun ne subsumait l'autre : il JETAIT son `endReasonHint` sur ses
 * branches pré-réponse (`wasPreAnswered ? missed : (hint ?? completed)`), et il
 * n'interrogeait pas `preAnswerEndProvesPickup`. La même règle, appliquée à un
 * seul des deux verbes, est la forme que ce dépôt appelle une jumelle.
 *
 * Deux affirmations, et c'est tout ce que cette fonction décide :
 *
 * 1. **Le serveur ne décide que du MANQUE.** Une fin pré-réponse ne vaut
 *    « manqué » que si personne n'avait décroché — ce que
 *    `preAnswerEndProvesPickup` tranche sur la ligne `CallParticipant`.
 * 2. **UN MANQUE EST UNE PAIRE, et elle ne se scinde pas.** Quand la fin vaut
 *    « manqué », le statut ET la raison disent `missed` — parce que les trois
 *    lecteurs d'aval lisent cette paire par des moitiés DIFFÉRENTES :
 *    `handleMissedCall` sur le STATUT, `sendCallCancellationPushes`
 *    (`CallEventsHandler` :456, qui éteint la sonnerie fantôme de qui n'a
 *    jamais rejoint) sur la RAISON, et `resolveOutcome` sur les deux. Garder
 *    `connectionLost` sous un statut `missed` rend donc l'appel à MOITIÉ
 *    manqué : le fil dit « manqué », la notification part, et la sonnerie
 *    fantôme n'est plus éteinte. Un refus déclaré a sa propre paire
 *    (`rejected` / `rejected`), que ces mêmes lecteurs connaissent.
 *    Cette règle tient par PRUDENCE devant ces trois lecteurs, pas par
 *    nécessité : le jour où `sendCallCancellationPushes` s'ancrera sur le
 *    statut qu'il veut dire (**#23570**), elle pourra se relire.
 * 3. **La raison annoncée traverse là où elle CHANGE le verdict** : sur une
 *    fin que la preuve de décroché sort du manque. C'est elle qui fait dire
 *    « Appel audio interrompu » plutôt que « manqué » à un lien perdu APRÈS
 *    le décroché (`FAILURE_END_REASONS`,
 *    `packages/shared/utils/call-summary.ts`).
 *
 * **Un refus DÉCLARÉ n'est pas un décroché** : il court-circuite la preuve de
 * décroché et reste un « manque » au sens de cette fonction. C'est l'asymétrie
 * de #23539 — le client déclare un refus, le serveur ne l'infère jamais — et
 * elle vaut dans les deux sens : la preuve de décroché ne peut pas ANNULER un
 * refus que le client vient d'énoncer.
 *
 * **Ce que cette fonction ne décide PAS : le STATUT.** Elle rend `isMissed`,
 * pas un `CallStatus`, parce que les deux verbes ne peuvent pas rendre les
 * mêmes statuts. `endCall` sait rendre `rejected` ; `leaveCall` ne sait pas,
 * ses trois gardes de diffusion (`CallEventsHandler` :746, :2497, :2750)
 * n'acceptant que la paire LITTÉRALE `'ended' | 'missed'` — y graver autre
 * chose ferait TAIRE `call:ended` et laisserait le pair « en appel » jusqu'au
 * ramassage de `CallCleanupService`. Rendre un `CallStatus` ici inviterait
 * chaque appelant à le graver tel quel.
 */
export type PreAnswerEndOutcome = {
  /** Vrai quand la fin vaut « manqué » : personne n'avait décroché. */
  readonly isMissed: boolean;
  /** La raison à GRAVER : `missed` sur un manque, la raison annoncée sinon. */
  readonly endReason: CallEndReason;
};

export const preAnswerEndOutcome = (input: {
  readonly wasPreAnswered: boolean;
  /** La raison APRÈS les rabats de sécurité propres au verbe. */
  readonly effectiveReason: CallEndReason;
  readonly pickup: PreAnswerPickupInput;
}): PreAnswerEndOutcome => {
  if (!input.wasPreAnswered) {
    return { isMissed: false, endReason: input.effectiveReason };
  }
  if (input.effectiveReason === CallEndReason.rejected) {
    return { isMissed: true, endReason: CallEndReason.rejected };
  }
  if (preAnswerEndProvesPickup(input.pickup)) {
    return { isMissed: false, endReason: input.effectiveReason };
  }
  if (ringJoinFailureIsNotAMiss(input.effectiveReason, input.pickup)) {
    return { isMissed: false, endReason: input.effectiveReason };
  }
  return { isMissed: true, endReason: CallEndReason.missed };
};

/**
 * UN DÉCROCHÉ QUI ÉCHOUE N'EST PAS UN APPEL MANQUÉ (#25503).
 *
 * Un appelé en SONNERIE SEULE (`reporterIsRingJoinOnly`) n'a, pour le serveur,
 * pas prouvé son décroché : sa fin pré-réponse se range « manqué ». Mais quand
 * ce même client ANNONCE un échec (`failed`) — le web qui
 * décroche un appel masqué sans relais TURN, par exemple —, il dit pourquoi
 * l'appel n'a pas pu s'établir : le ranger « manqué » ouvre une notification
 * « appel manqué » chez celui qui vient de décrocher et fait lire une absence
 * à l'appelant. La raison annoncée traverse donc, sous le statut `ended`, que
 * `FAILURE_END_REASONS` (`packages/shared/utils/call-summary.ts`) lit comme un
 * échec de connexion. Mêmes bornes que la preuve de décroché : tête-à-tête,
 * non-initiateur, ligne vivante. Un ancien client (sans marqueur, ou sans
 * raison) garde le sens d'avant (#9223), et `connectionLost` aussi : c'est la
 * raison d'une socket perdue pendant la sonnerie, un vrai manque (#24453).
 * Cette raison scinde la paire de la règle 2 ci-dessus : l'annulation des
 * sonneries fantômes lit donc aussi `failed` avant réponse (#25890).
 */
const ringJoinFailureIsNotAMiss = (reason: CallEndReason, pickup: PreAnswerPickupInput): boolean =>
  reason === CallEndReason.failed && pickup.reporterIsRingJoinOnly === true && reporterIsLiveDirectCallee(pickup);

/**
 * LE VERBE QUITTER NE SAIT PAS DIRE « REFUSÉ » (#23559).
 *
 * `endCall` grave `CallStatus.rejected` pour un refus déclaré par un
 * non-initiateur. `leaveCall` ne peut pas : TOUT ce qu'il grave est relu par
 * trois gardes du gestionnaire qui diffusent `call:ended` sur la paire
 * LITTÉRALE `'ended' || 'missed'` (`CallEventsHandler` :746 départ après
 * expiration de la grâce, :2497 `call:leave`, :2750 `call:force-leave`) — un
 * statut `rejected` y ferait TAIRE la diffusion, et le pair resterait « en
 * appel » jusqu'au ramassage de `CallCleanupService`. Et la garde de
 * l'« appel manqué » est keyed sur `missed` exactement, si bien qu'une raison
 * `rejected` gravée sous un statut `missed` rendrait « Appel refusé » dans le
 * fil PENDANT qu'une notification « appel manqué » partirait pour le même
 * appel : deux phrases contradictoires pour un seul geste.
 *
 * Un refus annoncé à travers ce verbe retombe donc sur la raison par défaut,
 * c'est-à-dire sur le comportement d'avant ce lot. Il n'y a qu'un seul
 * producteur de ce cas — la délégation de `endCall` vers `leaveCall` pour un
 * appel de GROUPE, qui passe la raison du client AVANT son rabat d'initiateur.
 * Rendre ce refus exige d'élargir les quatre gardes ensemble : c'est un lot à
 * lui, pas un effet de bord de celui-ci.
 */
export const leaveEffectiveReason = (hint: CallEndReason | undefined): CallEndReason => {
  const declared = hint ?? CallEndReason.completed;
  return declared === CallEndReason.rejected ? CallEndReason.completed : declared;
};

/**
 * QUI EST L'INITIATEUR, DEMANDÉ UNE SEULE FOIS (#23559).
 *
 * `participantId` et la ligne de l'initiateur vivent tous deux dans l'espace
 * `CallParticipant.participantId` → `Participant.id`. `CallSession.initiatorId`
 * est une clé `User.id`, une AUTRE collection : elle ne se compare pas à
 * `participantId`. La ligne de l'initiateur — étiquetée à la création par
 * `initiateCall` — est la seule identité comparable, et on ne filtre PAS sur
 * `leftAt` : un initiateur qui a déjà quitté reste l'initiateur.
 *
 * **Le verdict est FAIL-OPEN sur la preuve, et c'est écrit ici parce que cela
 * ne se voit pas au site d'appel** : sans ligne d'initiateur identifiable, la
 * fonction rend `false`, donc « non-initiateur », donc la preuve de décroché
 * peut passer. L'état n'est pas atteignable aujourd'hui (`initiateCall` écrit
 * toujours cette ligne, et aucun chemin ne supprime une ligne d'appel), mais
 * le jour où il le devient, l'annulation d'un initiateur serait lue comme un
 * décroché — et l'appelé perdrait son « appel manqué ». C'est la raison d'être
 * de ce site unique : la resserrer se fera ici, pour les deux verbes à la fois.
 */
export const reporterIsCallInitiator = (input: {
  readonly participants: ReadonlyArray<{ readonly participantId: string; readonly role: string | null }>;
  readonly participantId: string;
}): boolean => {
  const initiator = input.participants.find((row) => row.role === 'initiator');
  return !!initiator && initiator.participantId === input.participantId;
};
