/**
 * LE BUDGET D'UN GESTE DE RÉACTION, DÉPENSÉ ICI ET RENDU QUAND LA BASE N'A PAS
 * BOUGÉ (#22036).
 *
 * ## Le défaut
 *
 * Les quatre handlers de réaction du temps réel — message, pièce jointe,
 * publication, commentaire — débitent leur seau AU-DESSUS de leur garde
 * d'idempotence. Huit branches déclarent « rien n'a changé dans la base » et
 * rendent `success` ; dans les huit, le jeton restait consommé.
 *
 * C'est la forme que #21945 a fermée pour l'ENVOI, posée à la question
 * généralisée : *quel autre budget du temps réel est débité au-dessus d'une
 * garde qui rend l'écriture inutile ?*
 *
 * ## Ce qui rend le défaut réel et non théorique
 *
 * **Le dépôt NOMME la population concernée sur le site même de chaque garde.**
 * Les huit commentaires énumèrent les causes du no-op : « optimistic-UI
 * double-fire, **a socket retry after a lost ACK**, or a second device echoing
 * the same tap ». Et le rejeu n'est pas une hypothèse — l'outbox iOS porte une
 * sorte `.sendReaction` avec sa politique de réessai
 * (`OutboxRecord.swift`), aux côtés de `.sendMessage`.
 *
 * La garde d'idempotence a donc été écrite EN CONNAISSANCE du rejeu ; c'est le
 * budget, une dizaine de lignes plus haut, qui l'ignore.
 *
 * ## Sévérité — plus basse que #21945, et il faut le dire
 *
 * Les quatre seaux sont à **30 par minute**, contre **10 par 10 secondes** pour
 * `MESSAGE_SEND_PER_CONVERSATION` : la fenêtre est beaucoup moins serrée, donc
 * la saturation par rejeux est bien plus difficile à atteindre. **Piège armé et
 * imprécision de budget, pas panne mesurée** — aucune saturation observée.
 *
 * ## Pourquoi le rendu est BORNÉ
 *
 * Un rendu INCONDITIONNEL ferait d'un no-op une suite de lectures GRATUITE et
 * sans plafond : on fermerait un défaut de budget en ouvrant une surface
 * d'amplification. `replayAllowance` la borne, et au-delà un no-op paie comme
 * tout geste.
 *
 * **Ce que le rendu dispense de payer n'est PAS le même prix d'une famille à
 * l'autre, et c'est la mesure qui compte ici** (la question du cycle 237 : *que
 * devient GRATUIT quand je le rends ?*) :
 *
 * | famille | ce que le no-op a déjà payé avant sa garde |
 * |---|---|
 * | message (`ReactionHandler`) | résolution du réacteur + l'écriture tentée — la garde est AVANT l'agrégation |
 * | pièce jointe | résolution du participant, de la conversation, et le lien PJ↔message (IDOR) |
 * | publication | séparation d'activité, l'écriture tentée, **et l'agrégation** |
 * | commentaire | admission du fil, l'écriture tentée, **l'agrégation** et sa projection par lecteur |
 *
 * **Et sur les deux dernières, l'agrégation ne peut PAS passer sous la garde** :
 * elle compose le `data` de l'accusé, qu'un accusé nu fait rejeter au décodeur
 * iOS (`malformedResponse` — c'est écrit sur les deux sites). Ce n'est donc pas
 * une lecture gâchée qu'on dispenserait, c'est une lecture dont le client
 * REÇOIT le résultat et qu'il lui faut. La dispenser ne crée pas de valeur
 * gratuite ; elle élève un plafond, ce que la borne tient.
 *
 * Deux propriétés de cet arbitrage, et ce sont elles qui le rendent livrable :
 *
 * - **La dégradation est MONOTONE.** Allocation épuisée ⇒ le comportement
 *   redevient exactement celui d'avant ce lot. Un lot de budget qui ne peut pas
 *   être pire que l'état qu'il remplace n'a pas de pire cas à instruire.
 * - **L'allocation décide du RENDU, jamais de ce qui est SERVI.** Aucun refus
 *   neuf, aucun code client à lire, aucune moitié cliente à livrer. Un geste
 *   idempotent reste toujours honoré par son accusé `success`.
 *
 * ## Ce que ce module ne rend PAS
 *
 * - **Le jeton d'un geste REFUSÉ** — droits, blocage, sourdine, fil clos, cible
 *   introuvable. Un geste refusé coûte une unité partout dans le dépôt
 *   (#20795), sans quoi sonder une porte fermée redeviendrait gratuit. La
 *   structure l'interdit plutôt que de le recommander : le refus rend un budget
 *   dont `rendre` est un no-op, et il n'y a pas d'autre chemin vers le rendu.
 * - **Le jeton d'une fenêtre qui a ROULÉ** — `SocketRateLimiter.giveBack` est
 *   un no-op dès que l'identité de la fenêtre ne correspond plus : créditer la
 *   fenêtre suivante lui offrirait un jeton qu'elle n'a jamais chargé.
 */
import type { RateLimitConfig, RateLimitSpend } from '../../utils/socket-rate-limiter.js';

/**
 * La part du limiteur que ce module emploie — un PORT, pas la classe : le
 * module est pur et ses témoins tournent contre le vrai limiteur, mais rien ne
 * doit dépendre du magasin (`Map` aujourd'hui, Redis par #21946).
 */
export type ReactionBudgetLimiter = {
  spend(key: string, config: RateLimitConfig): Promise<RateLimitSpend>;
  giveBack(key: string, config: RateLimitConfig, spentWindow: number): Promise<void>;
};

export type UndoableReactionBudget = {
  /** `false` ⇒ le geste est refusé ; l'appelant compose SON refus. */
  readonly allowed: boolean;
  /** Ce qu'il reste de la fenêtre, en MILLISECONDES (jamais en secondes). */
  readonly resetInMs: number;
  /**
   * Rend le jeton de CE débit — à appeler quand, et seulement quand, la base
   * n'a PAS bougé (`unchanged`, « already absent »). Idempotent : un second
   * appel ne rendrait pas le débit d'un autre geste.
   */
  rendre(): Promise<void>;
};

/** Un débit ne se rend qu'UNE fois (même garde que `spendMessageSendBudget`). */
const once = (give: () => Promise<void>): (() => Promise<void>) => {
  let given: Promise<void> | null = null;
  return () => (given ??= give());
};

const NOTHING_TO_GIVE_BACK = async (): Promise<void> => undefined;

/**
 * Dépense le seau d'un geste de réaction, et rend de quoi le RENDRE si la base
 * ne bouge pas.
 *
 * `actorKey` est l'identité sous laquelle le seau compte — la MÊME que le
 * handler passait à `checkLimit`, parce qu'un rendu adressé à une autre clé
 * créditerait le seau de quelqu'un d'autre. Les quatre familles ne la composent
 * pas pareil (`userId` résolu pour trois, `userIdOrToken` pour la pièce
 * jointe) : ce module ne la choisit pas, il la reçoit.
 */
export async function spendReactionBudget(input: {
  readonly limiter: ReactionBudgetLimiter;
  readonly actorKey: string;
  readonly budget: RateLimitConfig;
  readonly replayAllowance: RateLimitConfig;
}): Promise<UndoableReactionBudget> {
  const { limiter, actorKey, budget, replayAllowance } = input;

  const spent = await limiter.spend(actorKey, budget);

  if (!spent.allowed) {
    return { allowed: false, resetInMs: spent.resetInMs, rendre: NOTHING_TO_GIVE_BACK };
  }

  return {
    allowed: true,
    resetInMs: spent.resetInMs,
    rendre: once(async () => {
      const allowance = await limiter.spend(actorKey, replayAllowance);
      if (!allowance.allowed) return;

      await limiter.giveBack(actorKey, budget, spent.window);
    }),
  };
}
