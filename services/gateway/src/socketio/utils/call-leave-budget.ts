/**
 * LE BUDGET DES VERBES DE DÉPART D'APPEL, DÉPENSÉ ICI ET RENDU QUAND RIEN N'A
 * ÉTÉ QUITTÉ (#23404).
 *
 * ## Le défaut
 *
 * `call:force-leave` et `call:leave` débitent `SOCKET_RATE_LIMITS.CALL_LEAVE`
 * — **20 par minute, seau PARTAGÉ** avec `call:end` — au-dessus d'une branche
 * qui ne fait rien :
 *
 * | verbe | branche de no-op |
 * |---|---|
 * | `call:force-leave` | la boucle sur les appels actifs ne trouve aucun participant non-`leftAt` ⇒ elle ne tourne pas ; **aucun ack n'existe sur ce verbe**, donc retour muet, rien écrit, rien diffusé |
 * | `call:leave` | participant déjà parti ⇒ `logger.warn` + `return` muet |
 *
 * ## Pourquoi celui-ci est le plus sévère du relevé de #23402
 *
 * **Le no-op n'est pas le cas du rejeu : c'est le cas NOMINAL, et le client le
 * PRESCRIT.** iOS émet `call:force-leave` avant CHAQUE appel sortant, en
 * pré-vol de nettoyage de zombie — `CallOutgoingDial.swift`, dont le
 * commentaire dit exactement ce que le budget ignorait : « Le force-leave est
 * idempotent (no-op si pas de zombie côté DB). » Il n'y a de zombie qu'après un
 * crash, un kill d'app ou un teardown de simulateur : **le cas courant est donc
 * le no-op**, et chaque appel sortant payait un jeton sur le seau qui servira
 * aussi à le TERMINER.
 *
 * ## Le bord de MÉTHODE qui l'a fait sortir du relevé
 *
 * Pour les verbes **sans ack** — toute la famille « fire-and-forget » des
 * appels — la question « existe-t-il une branche qui rend `success` ? », qui est
 * le discriminant littéral de #21945 et #22036, n'a aucune forme. Le
 * discriminant utile est *« ce verbe se tait-il SANS ERREUR après le débit, sans
 * rien écrire ni rien diffuser ? »*, et c'est lui qui fait sortir
 * `call:force-leave`. Un balayage écrit sur « rend `success` » l'aurait certifié
 * clos.
 *
 * ## Ce qui N'A PAS été choisi, et pourquoi (instruction écrite dans #23404)
 *
 * - **Retirer le pré-vol du client** : il répare une panne RÉELLE du serveur
 *   (une participation zombie ferme `call:initiate` pour toute la conversation
 *   par `CALL_ALREADY_ACTIVE`), et la rétrocompatibilité (#9223, #9231) impose
 *   que les versions iOS déjà livrées continuent de l'émettre. Un correctif
 *   serveur atteint tout le monde en un déploiement.
 * - **Donner au pré-vol son propre seau** : la surface d'abus de la famille
 *   passerait à 40/min **sans fermer le défaut de classe** — un geste qui
 *   n'écrit rien paierait toujours son jeton, dans un autre seau. Le seau reste
 *   PARTAGÉ, parce que « même intention » est juste des gestes qui FONT quelque
 *   chose ; le rendu ne dispense que ceux qui n'ont rien fait.
 *
 * ## Pourquoi le rendu est BORNÉ
 *
 * Un rendu INCONDITIONNEL ferait d'un no-op une lecture GRATUITE et sans
 * plafond. `SOCKET_RATE_LIMITS.CALL_LEAVE_NOOP` la borne, et son doc-comment
 * porte la dérivation de son chiffre.
 *
 * Deux propriétés de cet arbitrage, les mêmes que #21945 et #22036 :
 *
 * - **La dégradation est MONOTONE.** Allocation épuisée ⇒ le comportement
 *   redevient exactement celui d'avant ce lot.
 * - **L'allocation décide du RENDU, jamais de ce qui est SERVI.** Aucun refus
 *   neuf, aucun code client à lire.
 *
 * ## Ce que ce module ne rend PAS
 *
 * - **Le jeton d'un geste REFUSÉ** (#20795) — la structure l'interdit plutôt
 *   que de le recommander : le refus rend un budget dont `rendre` est un no-op.
 * - **Le jeton d'une fenêtre qui a ROULÉ** (#21946) — `giveBack` est un no-op
 *   dès que l'identité de la fenêtre ne correspond plus.
 * - **Un débit que la GRAPPE n'a pas compté** — `RateLimitSpend.clusterCounted`
 *   le déclare, et `giveBack` le respecte.
 * - **Un départ RÉEL** — la seule branche qui appelle `rendre` est celle où
 *   rien n'a été quitté.
 *
 * ## La mécanique est PARTAGÉE, l'arbitrage reste ici
 *
 * Ce module ne porte plus la mécanique du rendu : elle vit dans
 * `undoable-socket-budget.ts` (#23405, écrit par la famille qui en aurait fait
 * la cinquième copie). Ce qui reste ici est ce qui ne se partage pas — le
 * DISCRIMINANT de cette famille, son allocation, et l'arbitrage de sévérité
 * ci-dessus, que le prochain lot des appels viendra relire à cet endroit. Les
 * trois familles aînées (`message-send-budget`, `reaction-budget`,
 * `capture-budget`) restent à migrer : #23447.
 */
import { SOCKET_RATE_LIMITS, type RateLimitConfig } from '../../utils/socket-rate-limiter.js';

import { spendUndoable, type UndoableBudget, type UndoableBudgetLimiter } from './undoable-socket-budget.js';

export type CallLeaveBudgetLimiter = UndoableBudgetLimiter;
export type UndoableCallLeaveBudget = UndoableBudget;

/**
 * Dépense le seau d'un verbe de départ d'appel, et rend de quoi le RENDRE si
 * rien n'a été quitté.
 *
 * `actorKey` est l'identité sous laquelle le seau compte — la MÊME que les
 * handlers passaient à `checkSocketRateLimit`, parce qu'un rendu adressé à une
 * autre clé créditerait le seau de quelqu'un d'autre.
 */
export async function spendCallLeaveBudget(input: {
  readonly limiter: CallLeaveBudgetLimiter;
  readonly actorKey: string;
  readonly budget?: RateLimitConfig;
  readonly noopAllowance?: RateLimitConfig;
}): Promise<UndoableCallLeaveBudget> {
  return spendUndoable({
    limiter: input.limiter,
    actorKey: input.actorKey,
    budget: input.budget ?? SOCKET_RATE_LIMITS.CALL_LEAVE,
    allowance: input.noopAllowance ?? SOCKET_RATE_LIMITS.CALL_LEAVE_NOOP,
  });
}
