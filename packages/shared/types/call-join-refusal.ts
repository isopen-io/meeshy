/**
 * **CE QU'UN REFUS DE `call:join` PROUVE — ET CE QU'IL NE PROUVE PAS** (#23458, #23460).
 *
 * La passerelle met un code à TOUTE exception de `call:join`
 * (`parseCallHandlerError`, `services/gateway/src/socketio/utils/call-error-parsing.ts`,
 * qui coupe au premier deux-points et rend le message ENTIER quand il n'y en a pas) :
 * **un code n'est donc pas, en soi, une preuve d'absence de participation.** Un client
 * qui a une jointure en vol a besoin de savoir, du seul accusé, s'il reste une ligne
 * `CallParticipant` à quitter — c'est ce que cette loi répond.
 *
 * Relevé SUR la passerelle (`CallEventsHandler` § `CALL_EVENTS.JOIN`, puis
 * `CallService.joinCallAttempt`), dans l'ordre d'exécution : les quatre refus de PORTE
 * (avant toute lecture de l'appel) · `NOT_A_PARTICIPANT` (`resolveJoinParticipantId`,
 * puis les deux gardes d'appartenance) · `CALL_NOT_FOUND` / `CALL_ENDED` (appel
 * introuvable ou terminal) · `MAX_PARTICIPANTS_REACHED` (plafond lu AVANT la
 * transaction) · `CALL_STATE_CONFLICT` (transaction ANNULÉE deux fois) · puis, APRÈS
 * l'écriture, « Participant not found after joining » et toute levée du bloc
 * post-écriture, dont le code est un MESSAGE.
 *
 * `CALL_NOT_ACTIVE` y figure sans être atteignable par `call:join` aujourd'hui : il dit
 * « cet appel n'est plus actif », et le classer est la lecture sûre du jour où une
 * jointure l'emploie.
 *
 * **Le défaut est `sans-preuve`, et c'est la moitié qui compte.** Les refus
 * post-écriture de `call:join` n'ont pas de code à eux, donc une loi qui ne ferait payer
 * que des codes ÉNUMÉRÉS laisserait passer exactement la famille qui crée des fantômes.
 *
 * **Les codes sont écrits en LITTÉRAL, pas tirés de `CALL_ERROR_CODES`**, pour deux
 * raisons. La première est mesurée : importer cette carte ici la fait entrer dans le
 * chunk `call_engine` du web, qui n'en avait aucune autre raison — **+1,23 Ko, et le
 * plafond de 16 Ko dépassé** (dev rouge le 2026-12-12). La seconde est qu'un identifiant
 * partagé n'était pas la garde qu'on croyait : ce qui lie cette table à la passerelle est
 * le cliquet qui lit la SOURCE de la passerelle
 * (`services/gateway/src/__tests__/security/call-join-refusal-classes.test.ts`), et il
 * rougit sur un code mal orthographié comme sur un code neuf — ce qu'une constante ne
 * sait pas faire.
 */
export type CallJoinRefusalProof =
  /** La passerelle a PROUVÉ qu'il n'y a plus rien à quitter : l'appel est fini, ou n'existe pas. */
  | 'rien-a-quitter'
  /** Elle a PROUVÉ qu'aucune ligne `CallParticipant` n'a été écrite — refus avant la transaction, ou transaction annulée. */
  | 'aucune-ligne'
  /** Refusé à la PORTE, avant toute lecture de l'appel : authentification, anonymat, débit, schéma. */
  | 'refus-d-entree'
  /** Rien n'est prouvé — le refus peut SUIVRE l'écriture de la participation. */
  | 'sans-preuve';

/** `NO_ACK` — l'accusé PERDU. Il ne vient pas de la passerelle : il n'a, par construction, rien prouvé. */
export const CALL_JOIN_NO_ACK = 'NO_ACK' as const;

/**
 * **LA TABLE, ET LA PREUVE DE CHAQUE LIGNE.**
 *
 * - `NOT_A_PARTICIPANT` — ses trois sites sont en amont de la transaction, et le plus
 *   précoce est dans le gestionnaire lui-même.
 * - `MAX_PARTICIPANTS_REACHED` — le plafond est lu sur l'instantané de tête de tentative,
 *   APRÈS la branche `existingParticipant` (donc jamais sur une RÉACTIVATION) et AVANT
 *   `$transaction`.
 * - `CALL_STATE_CONFLICT` — levé seulement à la SECONDE tentative, et une tentative en
 *   conflit a jeté dans sa transaction (`lock.count === 0`) ou rendu `P2034` : les deux
 *   annulent le `tx.callParticipant.create` qui les précède.
 *
 * Les quatre `refus-d-entree` prouvent eux aussi l'absence de ligne, et ils ont pourtant
 * leur classe à eux : voir `refusPeutAvoirEcrit` et `refusProuveRienAQuitter`, dont les
 * défauts diffèrent.
 */
export const CALL_JOIN_REFUSAL_BY_CODE: Readonly<Record<string, CallJoinRefusalProof>> = {
  CALL_ENDED: 'rien-a-quitter',
  CALL_NOT_FOUND: 'rien-a-quitter',
  CALL_NOT_ACTIVE: 'rien-a-quitter',
  NOT_A_PARTICIPANT: 'aucune-ligne',
  MAX_PARTICIPANTS_REACHED: 'aucune-ligne',
  CALL_STATE_CONFLICT: 'aucune-ligne',
  NOT_AUTHENTICATED: 'refus-d-entree',
  PERMISSION_DENIED: 'refus-d-entree',
  RATE_LIMIT_EXCEEDED: 'refus-d-entree',
  VALIDATION_ERROR: 'refus-d-entree',
};

export const classerRefusDeJointure = (code: string): CallJoinRefusalProof =>
  CALL_JOIN_REFUSAL_BY_CODE[code] ?? 'sans-preuve';

/**
 * **RENONCER À UN DÉPART DÉJÀ DÛ EXIGE UNE PREUVE** — la question d'un vol ABANDONNÉ,
 * dont `abandon()` a inscrit la dette. Défaut : on PAIE.
 *
 * Élargir cet ensemble est la direction DANGEREUSE (#23429) : un code mal classé rouvre
 * une participation fantôme, qu'aucun des quatre niveaux de `CallCleanupService` ne
 * balaie tant que la session vit — et une ligne qui ne BAT jamais sort du relevé de
 * `getStaleHeartbeats`, donc le niveau 4 ne peut plus juger la session, qui survit
 * jusqu'au plafond horaire du niveau 2 (#23535). Les `refus-d-entree` n'y sont donc PAS,
 * bien qu'ils prouvent l'absence de ligne : le départ de trop qu'ils coûtent est absorbé
 * par l'idempotence de `call:end`, et les faire entrer se décide code par code, dans son
 * lot. Suivi : #23524.
 */
export const refusProuveRienAQuitter = (code: string): boolean => {
  const proof = classerRefusDeJointure(code);
  return proof === 'rien-a-quitter' || proof === 'aucune-ligne';
};

/**
 * **UN REFUS QUI N'A RIEN PROUVÉ DOIT SON DÉPART** — la question d'un vol COURANT, qui
 * ne doit RIEN encore. Défaut : on PAIE, parce qu'un refus post-écriture n'a pas de code
 * à lui (voir l'en-tête du fichier) et qu'une ligne laissée derrière est une présence
 * que les autres voient.
 *
 * Les deux questions ont donc des défauts OPPOSÉS, et chacun se trompe du côté sûr : on
 * ne renonce à une dette que sur preuve, et on n'en contracte une que faute de preuve.
 */
export const refusPeutAvoirEcrit = (code: string): boolean => classerRefusDeJointure(code) === 'sans-preuve';
