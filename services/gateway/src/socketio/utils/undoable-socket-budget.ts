/**
 * DÉPENSER UN SEAU SOCKET DE FAÇON RENDABLE — le cœur, une seule fois (#23405).
 *
 * ## Pourquoi il existe, et pourquoi MAINTENANT
 *
 * Le mécanisme « dépenser, puis rendre si rien n'a bougé, borné par une
 * allocation » a été écrit quatre fois (#21945 l'envoi, #22036 la réaction,
 * #23402 la capture, #23404 les départs d'appel). Les quatre ne diffèrent que
 * par leur DISCRIMINANT (« qu'est-ce qui compte comme "rien n'a bougé" ? ») et
 * par leur allocation ; la mécanique — la garde `once`, le `rendre` qui ne rend
 * rien à un refus, l'allocation interrogée avant le `giveBack` — est identique.
 *
 * #23404 avait écrit, dans son propre doc-comment, qu'extraire ce cœur était un
 * lot à part. **C'est #23405 qui a changé l'arbitrage** : la famille de
 * l'enregistrement d'appel en aurait écrit la CINQUIÈME copie, et une
 * cinquième copie n'est plus une dette, c'est un choix. Les trois familles
 * aînées restent à migrer (#23447) — ce qui se fait ici est le cœur et les deux
 * familles d'appel, pas un refactor transverse.
 *
 * ## Ce que ce module NE décide PAS
 *
 * Il ne sait rien de la famille qui l'emploie : ni ce qui compte comme un
 * no-op, ni la sévérité du défaut qu'il ferme, ni pourquoi l'allocation vaut ce
 * qu'elle vaut. **Ces arbitrages restent dans le module de chaque famille**, et
 * c'est délibéré : c'est là qu'un futur lot de cette famille les cherchera, et
 * les déplacer ici les rendrait moins probables à relire.
 *
 * ## Les deux propriétés qui rendent la famille livrable
 *
 * - **La dégradation est MONOTONE.** Allocation épuisée ⇒ le comportement
 *   redevient exactement celui d'avant le lot qui l'a posée.
 * - **L'allocation décide du RENDU, jamais de ce qui est SERVI.** Aucun refus
 *   neuf, aucun code client à lire.
 *
 * ## Ce qu'aucun appelant ne peut faire rendre
 *
 * - **Un geste REFUSÉ** (#20795) — la structure l'interdit plutôt que de le
 *   recommander : un refus rend un budget dont `rendre` est un no-op, et il n'y
 *   a pas d'autre chemin vers le rendu.
 * - **Un jeton dont la fenêtre a ROULÉ** (#21946) — `giveBack` est un no-op dès
 *   que l'identité de la fenêtre ne correspond plus.
 * - **Un débit que la GRAPPE n'a pas compté** — `RateLimitSpend.clusterCounted`
 *   le déclare, et `giveBack` le respecte.
 * - **Un rendu DEUX FOIS** — `once` garde l'idempotence : un second appel ne
 *   rendrait pas le débit d'un autre geste.
 */
import type { RateLimitConfig, RateLimitSpend } from '../../utils/socket-rate-limiter.js';

/**
 * La part du limiteur que ce module emploie — un PORT structurel, pas la
 * classe : le cœur est pur, et les témoins de chaque famille tournent contre le
 * VRAI limiteur (une propriété de COMPTE ne se mesure pas sur un double).
 */
export type UndoableBudgetLimiter = {
  spend(key: string, config: RateLimitConfig): Promise<RateLimitSpend>;
  giveBack(key: string, config: RateLimitConfig, spent: RateLimitSpend): Promise<void>;
};

export type UndoableBudget = {
  /** `false` ⇒ le geste est refusé ; l'appelant compose SON refus. */
  readonly allowed: boolean;
  /** Ce qu'il reste de la fenêtre, en MILLISECONDES (jamais en secondes). */
  readonly resetInMs: number;
  /**
   * Rend le jeton de CE débit — à appeler quand, et seulement quand, le
   * discriminant de la famille dit que rien n'a bougé. Idempotent.
   */
  rendre(): Promise<void>;
};

const once = (give: () => Promise<void>): (() => Promise<void>) => {
  let given: Promise<void> | null = null;
  return () => (given ??= give());
};

const NOTHING_TO_GIVE_BACK = async (): Promise<void> => undefined;

export async function spendUndoable(input: {
  readonly limiter: UndoableBudgetLimiter;
  readonly actorKey: string;
  readonly budget: RateLimitConfig;
  /** Ce qui BORNE le rendu : sans elle, un no-op deviendrait une lecture gratuite et sans plafond. */
  readonly allowance: RateLimitConfig;
}): Promise<UndoableBudget> {
  const { limiter, actorKey, budget, allowance } = input;

  const spent = await limiter.spend(actorKey, budget);

  if (!spent.allowed) {
    return { allowed: false, resetInMs: spent.resetInMs, rendre: NOTHING_TO_GIVE_BACK };
  }

  return {
    allowed: true,
    resetInMs: spent.resetInMs,
    rendre: once(async () => {
      const covered = await limiter.spend(actorKey, allowance);
      if (!covered.allowed) return;

      await limiter.giveBack(actorKey, budget, spent);
    }),
  };
}
