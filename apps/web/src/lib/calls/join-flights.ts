import { refusPeutAvoirEcrit, refusProuveRienAQuitter } from '@meeshy/shared/types/call-join-refusal';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

/**
 * LES RÉGLAGES QU'UNE JOINTURE ANNONCE — micro et caméra. Ils vivent ici, à côté du
 * registre des vols, parce que c'est le type que `requestJoin` exige de TOUT chemin de
 * jointure : un appelant qui ne peut pas le fournir est un appelant qui contourne la loi
 * des vols, et c'est exactement ce qui est arrivé à la rejointe de reconnexion (#23459).
 */
export type JoinSettings = { readonly audioEnabled: boolean; readonly videoEnabled: boolean };

/**
 * La marque additive d'une jointure : la sonnerie (#24453) OU la reprise née d'un geste (#26715). Une seule à la fois :
 * une jointure de sonnerie ne reprend jamais l'appel. Absente, la charge ne porte aucune des deux clés, jamais `false`.
 */
export type JoinMark = 'onRing' | 'takeOver';

/** La charge de `call:join`, son seul site de composition. */
export const joinPayload = (callId: string, settings: JoinSettings, mark?: JoinMark) => ({
  callId,
  ...(mark === 'onRing' ? { onRing: true as const } : {}),
  ...(mark === 'takeOver' ? { takeOver: true as const } : {}),
  settings,
});

export type JoinAckOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

export type JoinSettlement = { readonly kind: 'current' | 'abandoned'; readonly depart: string | null };

/**
 * **CE QU'UN REFUS FAIT DE L'APPEL LOCAL** — donc si la participation peut-être créée
 * est ABANDONNÉE, et doit être quittée (#23458).
 *
 * Trois des quatre chemins de jointure ferment l'appel sur un refus (`afterJoinAck` →
 * `finish('failed', code)`) : la ligne que la passerelle a peut-être écrite n'a plus de
 * propriétaire, et c'est un fantôme. **La rejointe de RECONNEXION ne la ferme pas** —
 * son rappel ne traite que `CALL_ENDED` et ignore tout autre code, par décision : la
 * personne EST dans l'appel, le média passe en P2P, et un accroc de réauthentification
 * ne doit pas y mettre fin. Lui faire contracter la dette enverrait `call:end` pour un
 * appel EN COURS — pire que le défaut qu'elle corrige.
 *
 * La déclaration est REQUISE, comme le `viewer` d'une porte de confidentialité : aucun
 * des deux défauts possibles n'est sûr (fermer un appel vivant, ou laisser un fantôme),
 * donc le choix ne se devine pas — il se dit au site qui connaît la suite.
 */
export type EffetDuRefus = 'ferme-l-appel' | 'laisse-l-appel-vivant';

type Flight = { readonly ticket: number; readonly callId: string; readonly abandoned: boolean; readonly effetDuRefus: EffetDuRefus };

type Due = { readonly callId: string; readonly owed: string; readonly admitted: boolean; readonly rejoined: boolean };

export type JoinFlights = {
  readonly begin: (callId: string, effetDuRefus: EffetDuRefus) => number;
  readonly abandon: (event: string) => boolean;
  readonly forget: () => void;
  readonly renounce: (callId: string) => void;
  readonly settle: (ticket: number, ack: JoinAckOutcome, liveCallId: string | null) => JoinSettlement;
};

/**
 * **LA LOI DU REFUS VIT DANS `@meeshy/shared`** (#23458, #23460) —
 * `types/call-join-refusal.ts`, qui porte la table des codes, le site de la passerelle
 * qui rend chacun, et la preuve de ce que chacun établit. Elle y est allée pour deux
 * raisons : la passerelle CONFRONTE sa propre source à cette classification
 * (`__tests__/security/call-join-refusal-classes.test.ts`), et le portage iOS / Android
 * de la règle (#23461) a besoin d'UNE autorité à refléter, pas d'une constante de web.
 *
 * Ce qu'il faut savoir ici, parce que c'est la forme du registre :
 *
 * - **la question d'un vol ABANDONNÉ est « puis-je renoncer à la dette inscrite ? »** —
 *   défaut NON, et seule une preuve (`refusProuveRienAQuitter`) y renonce ; élargir ce
 *   jeu rouvre la participation fantôme, et se décide code par code (#23429, #23524) ;
 * - **la question d'un vol COURANT est « ai-je laissé une ligne derrière moi ? »** —
 *   défaut OUI, parce qu'un refus POST-écriture n'a pas de code à lui : la passerelle
 *   l'attrape et son code est le premier segment du MESSAGE de l'erreur. `NO_ACK` est
 *   un `sans-preuve` comme un autre, ce qui retire le cas particulier que `lost()`
 *   portait.
 *
 * L'asymétrie qui décide des deux défauts : un départ de trop est absorbé par
 * l'idempotence de `call:end` quand l'appel est terminal, et sur un appel VIVANT il fait
 * ce que le lecteur local vient de demander — il raccroche ; un départ qui MANQUE laisse
 * une participation que les autres voient, et qu'aucun ramasse-miettes du dépôt ne retire
 * TANT QUE LA SESSION VIT — les quatre niveaux de `CallCleanupService` terminent une
 * SESSION, aucun ne balaie par PARTICIPANT. Et la formulation exacte est PIRE que
 * l'absolu : une ligne qui ne BAT jamais sort du relevé de `getStaleHeartbeats`, donc le
 * niveau 4 ne peut plus juger la session (il exige autant de participants périmés que de
 * participants), qui survit jusqu'au plafond horaire du niveau 2. **Un fantôme tient la
 * session ouverte** (#23535).
 */

/** La passerelle a pu ADMETTRE un vol abandonné : accusé positif, ou refus qui n'a pas
 *  prouvé qu'il n'y avait plus rien à quitter. */
const admitted = (ack: JoinAckOutcome): boolean => ack.ok || !refusProuveRienAQuitter(ack.code);

/** Un vol COURANT a pu laisser une ligne derrière lui — accusé perdu compris, `NO_ACK`
 *  étant un `sans-preuve` comme un autre. */
const peutAvoirLaisseUneLigne = (ack: JoinAckOutcome): boolean => !ack.ok && refusPeutAvoirEcrit(ack.code);

export const createJoinFlights = (): JoinFlights => {
  let next = 0;
  let current: Flight | null = null;
  let pending: ReadonlyArray<Flight> = [];
  let dues: ReadonlyArray<Due> = [];

  const dueOf = (callId: string): Due | null => dues.find((due) => due.callId === callId) ?? null;
  const withDue = (due: Due): void => {
    dues = [...dues.filter((other) => other.callId !== due.callId), due];
  };

  const begin = (callId: string, effetDuRefus: EffetDuRefus): number => {
    next += 1;
    current = { ticket: next, callId, abandoned: false, effetDuRefus };
    pending = [...pending, current];
    return next;
  };

  const abandon = (event: string): boolean => {
    if (current === null) return false;
    const flight: Flight = { ...current, abandoned: true };
    pending = pending.map((candidate) => (candidate.ticket === flight.ticket ? flight : candidate));
    withDue({ callId: flight.callId, owed: event, admitted: dueOf(flight.callId)?.admitted ?? false, rejoined: false });
    current = null;
    return true;
  };

  /**
   * **OUBLIER LA JOINTURE COURANTE SANS LUI DEVOIR DE DÉPART** — la remise à zéro du
   * moteur, et rien d'autre. Toute FIN passe par `abandon`, qui garde la dette : c'est le
   * défaut de #23443, où `finish` oubliait INCONDITIONNELLEMENT.
   *
   * **Elle ne touche NI `dues` NI `pending`**, et ce n'est pas un détail : c'est ce qui
   * rend `resetToIdle` sûr — une dette déjà inscrite par `abandon` survit au démarrage de
   * l'appel suivant, et son départ part à l'arrivée de l'accusé tardif. Un témoin le
   * garde, parce qu'une mutation qui ferait aussi vider `dues` passait au VERT.
   *
   * **Elle n'est PAS la bonne réponse à une fin SERVIE**, `call:ended` et
   * `call:force-leave` comprises : la passerelle ne peut pas avoir fermé une
   * participation que la jointure en vol n'a pas encore créée, et c'est la jointure qui
   * la crée ensuite. Les deux appels que le premier jet de #23443 avait posés là ont été
   * retirés après audit adversarial — ils laissaient un exclu revenir dans l'appel sans
   * que rien ne l'en sorte. Le seul juge de « y a-t-il quelque chose à quitter ? » est
   * l'accusé de CETTE jointure (`admitted`).
   */
  const forget = (): void => {
    current = null;
  };

  /**
   * **CÉDER L'APPEL À UN AUTRE APPAREIL DU COMPTE** (#25701, `already-answered`) : la passerelle
   * clôt la participation PAR UTILISATEUR, donc aucune des jointures en vol de cet appel ne doit
   * un départ — il terminerait l'appel que l'appareil gagnant tient. Ses vols SORTENT du registre,
   * dettes comprises : leur accusé tardif ne trouve plus rien à payer, et ils ne retiennent pas la
   * dette d'une jointure ultérieure du même appel (`pending.some` ne les voit plus).
   */
  const renounce = (callId: string): void => {
    if (current?.callId === callId) current = null;
    pending = pending.filter((flight) => flight.callId !== callId);
    dues = dues.filter((due) => due.callId !== callId);
  };

  /**
   * **LA DETTE APPARTIENT AU VOL, PAS À SON RANG** (audit adversarial de #23458). Le
   * premier jet exigeait `isCurrent`, et trois états la perdaient en silence :
   *
   * - **SUPPLANTÉ** — `begin()` écrase `current` sans régler le vol qu'il remplace, qui
   *   reste dans `pending`, non abandonné et sans dette. Atteignable : le rappel de
   *   `listenCallEvents` part à CHAQUE réauthentification, et sa garde (`isCallLive`,
   *   donc `phase !== 'ended'`) passe en phase `connecting` — c'est-à-dire pendant que
   *   `joinExisting` / `joinLive` / `accept` attendent leur accusé.
   * - **OUBLIÉ** — `forget()` remet `current` à `null` ; `retry`, `dispose` et `decline`
   *   atteignent `resetToIdle` sans garde de phase.
   * - et dans les deux cas le refus post-écriture ne payait RIEN, alors qu'un vol unique
   *   payait : la propriété ne tenait que sur l'entrelacement le plus simple.
   *
   * Ce qui protège un appel VIVANT n'est donc pas le rang mais `settle` : une autre
   * jointure du même appel encore en vol fait ATTENDRE la dette (`pending.some`), et un
   * appel rejoint la fait RENONCER (`rejoined`).
   *
   * **Et c'est là que le rang garde un rôle, le seul : `rejoined` se propage à une dette
   * ANCIENNE et s'efface sur une dette FRAÎCHE.** Le vol COURANT est la tentative la
   * plus récente : s'il échoue, le « cet appel a été rejoint » d'avant est périmé — le
   * garder referait renoncer à un départ dû (mesuré : la troisième jointure perdue de
   * `engine-join-no-ack-after-rejoin` cessait de payer le sien). Un vol SUPPLANTÉ ou
   * OUBLIÉ, lui, a un successeur : si celui-ci rejoint l'appel, le lecteur y est, et
   * effacer le drapeau raccrocherait un appel vivant.
   */
  const record = (flight: Flight, isCurrent: boolean, ack: JoinAckOutcome): Due | null => {
    const due = dueOf(flight.callId);
    if (flight.effetDuRefus === 'ferme-l-appel' && peutAvoirLaisseUneLigne(ack))
      return { callId: flight.callId, owed: due?.owed ?? CLIENT_EVENTS.CALL_END, admitted: true, rejoined: isCurrent ? false : (due?.rejoined ?? false) };
    if (due === null) return null;
    return { ...due, admitted: due.admitted || (flight.abandoned && admitted(ack)), rejoined: due.rejoined || (isCurrent && ack.ok) };
  };

  const settle = (ticket: number, ack: JoinAckOutcome, liveCallId: string | null): JoinSettlement => {
    const isCurrent = current?.ticket === ticket;
    const kind = isCurrent ? 'current' : 'abandoned';
    if (isCurrent) current = null;
    const flight = pending.find((candidate) => candidate.ticket === ticket) ?? null;
    pending = pending.filter((candidate) => candidate.ticket !== ticket);
    const due = flight === null ? null : record(flight, isCurrent, ack);
    if (due === null) return { kind, depart: null };
    if (pending.some((candidate) => candidate.callId === due.callId)) {
      withDue(due);
      return { kind, depart: null };
    }
    // #23393 — UN APPEL VIVANT SANS VOL EN COURS NE PROUVE PAS QUE LE LECTEUR Y EST.
    // `liveCallId` dit que l'appel est vivant LOCALEMENT ; la seule preuve qu'une
    // jointure a ABOUTI est `rejoined`, posé par un accusé positif. Ce terme-ci
    // RENONÇAIT à la dette sur la présomption, et la fenêtre où la présomption est
    // fausse est atteignable : l'appel est vivant, sa rejointe n'a pas encore commencé
    // (micro en cours d'acquisition), donc ni vol en vol ni jointure aboutie — puis
    // elle est refusée, et la participation admise par le vol abandonné reste ouverte.
    // Un fantôme qui ne BAT jamais tient la session ouverte jusqu'au plafond horaire
    // (voir l'en-tête, #23535).
    //
    // Les deux cas légitimes n'ont jamais eu besoin de ce terme : une autre jointure du
    // même appel ENCORE EN VOL fait attendre la dette (`pending.some`, juste au-dessus),
    // et une jointure ABOUTIE la fait renoncer (`rejoined`).
    //
    // L'asymétrie qui rend « attendre » sûr, et c'est elle qui décide : une dette TENUE
    // ne peut pas raccrocher un appel vivant — au pire elle n'est jamais payée, ce qui
    // est l'état d'avant ce lot. Y renoncer sur une présomption, si.
    if (due.admitted && !due.rejoined && !isCurrent && liveCallId === due.callId) {
      withDue(due);
      return { kind, depart: null };
    }
    dues = dues.filter((other) => other.callId !== due.callId);
    return { kind, depart: due.admitted && !due.rejoined ? due.owed : null };
  };

  return { begin, abandon, forget, renounce, settle };
};
