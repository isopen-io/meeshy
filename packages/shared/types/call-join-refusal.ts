import { CALL_ERROR_CODES } from './call-error-codes.js';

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
 * `CallService.joinCallAttempt`), dans l'ordre d'exécution :
 *
 * | moment | refus | classe |
 * |---|---|---|
 * | à la PORTE, avant toute lecture de l'appel | `NOT_AUTHENTICATED`, `PERMISSION_DENIED` (anonyme), `RATE_LIMIT_EXCEEDED`, `VALIDATION_ERROR` | `refus-d-entree` |
 * | `resolveJoinParticipantId`, puis les deux gardes d'appartenance de `joinCallAttempt` | `NOT_A_PARTICIPANT` | `aucune-ligne` |
 * | l'appel est introuvable ou terminal | `CALL_NOT_FOUND`, `CALL_ENDED` | `rien-a-quitter` |
 * | le plafond, lu AVANT la transaction | `MAX_PARTICIPANTS_REACHED` | `aucune-ligne` |
 * | la transaction ANNULÉE deux fois (`version` concurrente, ou `P2034`) | `CALL_STATE_CONFLICT` | `aucune-ligne` |
 * | **APRÈS** `tx.callParticipant.create` et `socket.join` | « Participant not found after joining », et toute levée du bloc post-écriture (adaptateur, `fetchSockets`), dont le code est un MESSAGE | `sans-preuve` |
 *
 * `CALL_NOT_ACTIVE` figure dans `rien-a-quitter` sans qu'aucun chemin de jointure ne le
 * rende aujourd'hui : il dit « cet appel n'est plus actif », et le classer là est la
 * lecture sûre du jour où une jointure l'emploie.
 *
 * **Le défaut est `sans-preuve`, et c'est la moitié qui compte.** Les refus
 * post-écriture de `call:join` n'ont pas de code à eux : la passerelle les attrape et
 * leur code est le premier segment de leur MESSAGE. Une loi qui ne ferait payer que des
 * codes ÉNUMÉRÉS laisserait donc passer exactement la famille qui crée des fantômes.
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

const RIEN_A_QUITTER: ReadonlySet<string> = new Set<string>([
  CALL_ERROR_CODES.CALL_ENDED,
  CALL_ERROR_CODES.CALL_NOT_FOUND,
  'CALL_NOT_ACTIVE',
]);

/**
 * **LES TROIS REFUS QUI PROUVENT QU'AUCUNE LIGNE N'A ÉTÉ ÉCRITE** (#23460), chacun avec
 * sa preuve relevée sur `CallService` :
 *
 * - `NOT_A_PARTICIPANT` — les trois sites sont en amont de la transaction, et le plus
 *   précoce est dans le gestionnaire lui-même (`resolveJoinParticipantId`) ;
 * - `MAX_PARTICIPANTS_REACHED` — le plafond est lu sur l'instantané chargé en tête de
 *   tentative, APRÈS la branche `existingParticipant` (donc jamais sur une
 *   RÉACTIVATION : un utilisateur déjà en ligne sort par `rejoined: true` avant d'y
 *   arriver) et AVANT `$transaction` ;
 * - `CALL_STATE_CONFLICT` — levé seulement à la SECONDE tentative, et une tentative en
 *   conflit a jeté dans sa transaction (`lock.count === 0`) ou rendu `P2034` : les deux
 *   annulent le `tx.callParticipant.create` qui les précède.
 */
const AUCUNE_LIGNE: ReadonlySet<string> = new Set<string>([
  CALL_ERROR_CODES.NOT_A_PARTICIPANT,
  CALL_ERROR_CODES.MAX_PARTICIPANTS_REACHED,
  CALL_ERROR_CODES.CALL_STATE_CONFLICT,
]);

/**
 * Les quatre refus que la passerelle oppose AVANT de lire quoi que ce soit de l'appel.
 * Ils prouvent eux aussi qu'aucune ligne n'existe — et ils ont pourtant leur classe à
 * eux, parce que les deux questions de `join-flights` n'ont pas le même défaut : voir
 * `refusPeutAvoirEcrit` et `refusProuveRienAQuitter`.
 */
const REFUS_D_ENTREE: ReadonlySet<string> = new Set<string>([
  CALL_ERROR_CODES.NOT_AUTHENTICATED,
  CALL_ERROR_CODES.PERMISSION_DENIED,
  CALL_ERROR_CODES.RATE_LIMIT_EXCEEDED,
  CALL_ERROR_CODES.VALIDATION_ERROR,
]);

/** Les trois ensembles ÉNUMÉRÉS, pour les gardes qui doivent les confronter à la passerelle. */
export const CALL_JOIN_REFUSALS_BY_PROOF: {
  readonly [K in Exclude<CallJoinRefusalProof, 'sans-preuve'>]: ReadonlySet<string>;
} = {
  'rien-a-quitter': RIEN_A_QUITTER,
  'aucune-ligne': AUCUNE_LIGNE,
  'refus-d-entree': REFUS_D_ENTREE,
};

export const classerRefusDeJointure = (code: string): CallJoinRefusalProof => {
  if (RIEN_A_QUITTER.has(code)) return 'rien-a-quitter';
  if (AUCUNE_LIGNE.has(code)) return 'aucune-ligne';
  if (REFUS_D_ENTREE.has(code)) return 'refus-d-entree';
  return 'sans-preuve';
};

/**
 * **RENONCER À UN DÉPART DÉJÀ DÛ EXIGE UNE PREUVE** — la question d'un vol ABANDONNÉ,
 * dont `abandon()` a inscrit la dette. Défaut : on PAIE.
 *
 * Élargir cet ensemble est la direction DANGEREUSE (#23429) : un code mal classé rouvre
 * une participation fantôme, qu'aucun des quatre niveaux de `CallCleanupService` ne
 * balaie (ils terminent une SESSION, aucun ne balaie par PARTICIPANT), et le symptôme
 * est muet — et la formulation exacte est PIRE que l'absolu : une ligne qui ne BAT jamais
 * sort du relevé de `getStaleHeartbeats`, donc le niveau 4 ne peut plus juger la session
 * (il exige autant de participants périmés que de participants), qui survit jusqu'au
 * plafond horaire du niveau 2. **Un fantôme tient la session ouverte** (#23535). Les
 * `refus-d-entree` n'y sont donc PAS, bien qu'ils prouvent l'absence de
 * ligne : le départ de trop qu'ils coûtent est absorbé par l'idempotence de `call:end`,
 * et les faire entrer se décide code par code, dans son lot. Suivi : #23524.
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
