import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

/**
 * LES RÉGLAGES QU'UNE JOINTURE ANNONCE — micro et caméra. Ils vivent ici, à côté du
 * registre des vols, parce que c'est le type que `requestJoin` exige de TOUT chemin de
 * jointure : un appelant qui ne peut pas le fournir est un appelant qui contourne la loi
 * des vols, et c'est exactement ce qui est arrivé à la rejointe de reconnexion (#23459).
 */
export type JoinSettings = { readonly audioEnabled: boolean; readonly videoEnabled: boolean };

export type JoinAckOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

export type JoinSettlement = { readonly kind: 'current' | 'abandoned'; readonly depart: string | null };

type Flight = { readonly ticket: number; readonly callId: string; readonly abandoned: boolean };

type Due = { readonly callId: string; readonly owed: string; readonly admitted: boolean; readonly rejoined: boolean };

export type JoinFlights = {
  readonly begin: (callId: string) => number;
  readonly abandon: (event: string) => boolean;
  readonly forget: () => void;
  readonly settle: (ticket: number, ack: JoinAckOutcome, liveCallId: string | null) => JoinSettlement;
};

/**
 * **LES SEULS REFUS QUI PROUVENT QU'IL N'Y A PLUS RIEN À QUITTER** (#23429).
 *
 * La passerelle met un code à TOUTE exception de `call:join`
 * (`parseCallHandlerError`, `services/gateway/src/socketio/utils/call-error-parsing.ts`).
 * Relevés SUR la passerelle, les codes qu'elle peut rendre à ce verbe sont
 * `NOT_AUTHENTICATED`, `PERMISSION_DENIED`, `RATE_LIMIT_EXCEEDED`, `VALIDATION_ERROR`,
 * `NOT_A_PARTICIPANT`, `MAX_PARTICIPANTS_REACHED`, `CALL_STATE_CONFLICT`,
 * `CALL_NOT_FOUND`, `CALL_ENDED`, tout message recoupé au premier deux-points — et
 * **« Participant not found after joining », levé APRÈS que `joinCall` a créé la
 * participation ET rejoint la room**. Un code n'est donc pas une preuve d'absence.
 *
 * D'où le SENS de `admitted` : on renonce au départ dû sur PREUVE, jamais sur la seule
 * présence d'un échec. L'asymétrie qui le décide : un départ de trop est absorbé par
 * l'idempotence de `call:end` quand l'appel est déjà terminal, et sur un appel VIVANT il
 * fait ce que le lecteur local vient de demander — il raccroche ; un départ qui MANQUE
 * laisse une participation que les autres voient, et qu'aucun ramasse-miettes du dépôt
 * ne retire (les quatre niveaux de `CallCleanupService` terminent une SESSION, aucun ne
 * balaie par PARTICIPANT).
 *
 * `CALL_NOT_ACTIVE` y figure sans être atteignable par `call:join` aujourd'hui — ses
 * producteurs sont l'aperçu, la modération, le cadre vivant, l'enregistrement et
 * l'invitation. Il dit « cet appel n'est plus actif », et le classer ici est la lecture
 * sûre du jour où un chemin de jointure l'emploie.
 *
 * **Trois codes PROUVENT en réalité qu'aucune ligne n'a été créée** —
 * `NOT_A_PARTICIPANT`, `MAX_PARTICIPANTS_REACHED` et `CALL_STATE_CONFLICT`, tous levés
 * avant la transaction d'écriture ou après son annulation. Les classer ici épargnerait
 * un `call:end` inutile et un jeton du seau PARTAGÉ des départs. Ce lot ne les y met
 * PAS : élargir le jeu de preuve est la direction DANGEREUSE — un code mal classé
 * rouvre le fantôme — et cela s'instruit dans son propre lot. Suivi : #23460.
 */
export const REFUS_QUI_PROUVE_LA_FIN: ReadonlySet<string> = new Set(['CALL_ENDED', 'CALL_NOT_FOUND', 'CALL_NOT_ACTIVE']);


/** Un accusé PERDU — employé par `record` pour la jointure COURANTE, dont la perte
 *  doit son départ (lot `NO_ACK` de `dev`). Il reste nommé bien que `admitted` ne
 *  l'interroge plus : `NO_ACK` n'appartient pas au jeu de preuve, donc une perte est
 *  déjà une admission possible. */
const lost = (ack: JoinAckOutcome): boolean => !ack.ok && ack.code === 'NO_ACK';
const admitted = (ack: JoinAckOutcome): boolean => ack.ok || !REFUS_QUI_PROUVE_LA_FIN.has(ack.code);

export const createJoinFlights = (): JoinFlights => {
  let next = 0;
  let current: Flight | null = null;
  let pending: ReadonlyArray<Flight> = [];
  let dues: ReadonlyArray<Due> = [];

  const dueOf = (callId: string): Due | null => dues.find((due) => due.callId === callId) ?? null;
  const withDue = (due: Due): void => {
    dues = [...dues.filter((other) => other.callId !== due.callId), due];
  };

  const begin = (callId: string): number => {
    next += 1;
    current = { ticket: next, callId, abandoned: false };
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

  const record = (flight: Flight, isCurrent: boolean, ack: JoinAckOutcome): Due | null => {
    const due = dueOf(flight.callId);
    if (isCurrent && lost(ack)) return { callId: flight.callId, owed: due?.owed ?? CLIENT_EVENTS.CALL_END, admitted: true, rejoined: false };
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
    dues = dues.filter((other) => other.callId !== due.callId);
    const rejoined = due.rejoined || (!isCurrent && liveCallId === due.callId);
    return { kind, depart: due.admitted && !rejoined ? due.owed : null };
  };

  return { begin, abandon, forget, settle };
};
