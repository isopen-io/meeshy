/**
 * LE BUDGET DES TROIS VERBES DE L'ENREGISTREMENT D'APPEL, DÉPENSÉ ICI ET RENDU
 * QUAND LE GESTE N'A EU AUCUN EFFET (#23405).
 *
 * ## Le défaut
 *
 * `SOCKET_RATE_LIMITS.CALL_RECORDING` (20/min) est débité au-dessus de **deux
 * branches qui rendent `success` sans rien écrire ni rien diffuser** :
 *
 * | branche | ce qui se passe |
 * |---|---|
 * | `stop` d'un enregistrement **déjà arrêté** | `markStopped` perd la course, `stopRow` rend `[]`, l'ack reste `{ success: true, recordingId }` |
 * | `consent` **déjà donné**, fil encore en attente | `evaluateConsent` rend `accepted`, `addConsent` est idempotent, `tryStart` n'est pas atteint |
 *
 * Quatrième et dernier budget de la classe relevée par #23402 (48 entrées de la
 * table plus 8 déclarées ailleurs) ; les trois autres sont #21945, #22036 et
 * #23404.
 *
 * ## Sévérité : piège armé, pas panne mesurée — et il faut le dire
 *
 * **Aucun rejeu automatique n'existe côté client** : le SDK iOS traite
 * l'échéance comme un refus et **ne réémet pas**
 * (`MessageSocketManager+CallRecording.swift`). La population est le
 * double-appui d'interface et un second appareil qui fait écho. C'est donc la
 * sévérité de #22036 — imprécision de budget et piège armé — et non celle de
 * #23402, dont le rejeu était PRESCRIT par deux clients et dont la saturation
 * perdait une annonce de confidentialité. Ne pas le livrer comme urgent ; ne
 * pas le fermer comme nul.
 *
 * ## Les deux no-op sont de natures DIFFÉRENTES, et c'est pourquoi le
 * discriminant ne vit pas ici
 *
 * L'issue demandait de trancher les deux séparément, et la question posée était
 * juste : un consentement déjà donné pourrait être une LECTURE SERVIE (« et
 * maintenant, démarre-t-on ? »), ce qui relèverait de la raison « lit et sert à
 * chaque fois » du relevé et n'aurait rien à rendre.
 *
 * **Mesuré : ce n'en est pas une.** L'ack d'un consentement est
 * `{ success: true, recordingId }` — il ne porte NI la phase du fil, NI la
 * liste des consentements, NI le démarrage. Ce qui apprend au client que
 * l'enregistrement a commencé est la DIFFUSION `started`, et elle ne part que
 * sur la transition. Un consentement répété ne sert donc aucune valeur : c'est
 * un geste sans effet, comme l'arrêt d'un enregistrement déjà arrêté.
 *
 * **Mais les deux ne se RECONNAISSENT pas pareil**, et c'est la raison pour
 * laquelle `RecordingOutcome.sansEffet` est déclaré par l'autorité et non
 * déduit ici : un éventail VIDE est l'issue nominale d'un premier consentement
 * qui a bien écrit (les autres n'ont pas encore consenti) autant que celle d'un
 * consentement répété qui n'a rien fait. Seule la LIGNE, lue avant l'écriture
 * idempotente, distingue les deux. Un handler qui aurait déduit l'inertie de
 * `broadcasts.length === 0` aurait rendu le jeton du premier consentement de
 * chaque fil — un rendu de trop, sur la branche la plus fréquente.
 *
 * ## Ce que ce module ne rend PAS
 *
 * La liste est celle du cœur (`undoable-socket-budget.ts`) : un geste REFUSÉ
 * (#20795), une fenêtre qui a ROULÉ (#21946), un débit que la grappe n'a pas
 * compté, un rendu deux fois. Et, propre à cette famille : un geste dont
 * l'autorité ne DÉCLARE pas l'inertie — l'absence est le défaut sûr.
 */
import { SOCKET_RATE_LIMITS, type RateLimitConfig } from '../../utils/socket-rate-limiter.js';

import { spendUndoable, type UndoableBudget, type UndoableBudgetLimiter } from './undoable-socket-budget.js';

export type CallRecordingBudgetLimiter = UndoableBudgetLimiter;
export type UndoableCallRecordingBudget = UndoableBudget;

export async function spendCallRecordingBudget(input: {
  readonly limiter: CallRecordingBudgetLimiter;
  readonly actorKey: string;
  readonly budget?: RateLimitConfig;
  readonly noopAllowance?: RateLimitConfig;
}): Promise<UndoableCallRecordingBudget> {
  return spendUndoable({
    limiter: input.limiter,
    actorKey: input.actorKey,
    budget: input.budget ?? SOCKET_RATE_LIMITS.CALL_RECORDING,
    allowance: input.noopAllowance ?? SOCKET_RATE_LIMITS.CALL_RECORDING_NOOP,
  });
}
