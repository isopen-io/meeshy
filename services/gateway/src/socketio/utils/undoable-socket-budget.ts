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
 * cinquième copie n'est plus une dette, c'est un choix.
 *
 * **LES TROIS FAMILLES AÎNÉES SONT MIGRÉES DEPUIS #23447**, et c'est ce lot qui
 * a généralisé le cœur à N débits — la seule chose que l'envoi avait de plus.
 * Un relevé y a corrigé une prémisse de l'issue : `capture-budget` était censé
 * gouverner PLUSIEURS débits sous UNE allocation (son `ReclaimableSpend`), ce
 * qui n'est plus vrai depuis que #23409 a retiré son canal `extras` — mesuré,
 * l'identifiant n'existe plus dans le dépôt. Les cinq familles sont donc
 * désormais, sans exception, des déclarations au-dessus de ce fichier.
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
 * - **Un débit pris AVANT celui qui a refusé** — la chaîne s'arrête au premier
 *   refus et ne rend rien : un geste refusé coûte une unité partout ailleurs
 *   dans le dépôt (#20795), et c'est une rafale, donc le débit est légitime.
 *   C'est la décision de #21945 pour le jeton de COMPTE d'un envoi que le seau
 *   de CONVERSATION refuse, et elle est désormais portée par la STRUCTURE.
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

/** Un débit : la clé sous laquelle il compte, et le seau qu'il dépense. */
export type UndoableDebit = { readonly key: string; readonly budget: RateLimitConfig };

/** Le refus d'une chaîne : QUEL débit a refusé, et ce qu'il reste de sa fenêtre. */
export type UndoableChainRefusal = { readonly debit: UndoableDebit; readonly resetInMs: number };

export type UndoableChain = {
  /** `null` ⇒ tous les débits sont passés ; sinon, de quoi composer le refus et rien d'autre. */
  readonly refusal: UndoableChainRefusal | null;
  /**
   * Ce qu'il reste de la fenêtre, en MILLISECONDES : celle du débit qui a
   * REFUSÉ, ou — sur une chaîne admise — celle du PREMIER débit. Une valeur
   * agrégée sur plusieurs fenêtres ne voudrait rien dire, et la seule famille à
   * plusieurs débits ne la lit pas sur le chemin admis.
   */
  readonly resetInMs: number;
  /** Rend les jetons de TOUS les débits pris, dans leur ordre. Idempotent. */
  rendre(): Promise<void>;
};

const once = (give: () => Promise<void>): (() => Promise<void>) => {
  let given: Promise<void> | null = null;
  return () => (given ??= give());
};

const NOTHING_TO_GIVE_BACK = async (): Promise<void> => undefined;

/**
 * Dépense une CHAÎNE de débits, dans l'ordre, et rend de quoi les RENDRE tous.
 *
 * **Le premier refus arrête la chaîne, et ne rend rien de ce qui précède** —
 * voir « ce qu'aucun appelant ne peut faire rendre », quatrième point.
 *
 * Une chaîne d'UN débit est le cas dominant : {@link spendUndoable} en est le
 * sucre, et c'est elle que quatre des cinq familles emploient.
 */
export async function spendUndoableChain(input: {
  readonly limiter: UndoableBudgetLimiter;
  readonly debits: readonly UndoableDebit[];
  /** Ce qui BORNE le rendu : sans elle, un no-op deviendrait une lecture gratuite et sans plafond. */
  readonly allowance: UndoableDebit;
}): Promise<UndoableChain> {
  const { limiter, debits, allowance } = input;

  const taken: { readonly debit: UndoableDebit; readonly spent: RateLimitSpend }[] = [];

  for (const debit of debits) {
    // eslint-disable-next-line no-await-in-loop
    const spent = await limiter.spend(debit.key, debit.budget);
    if (!spent.allowed) {
      return { refusal: { debit, resetInMs: spent.resetInMs }, resetInMs: spent.resetInMs, rendre: NOTHING_TO_GIVE_BACK };
    }
    taken.push({ debit, spent });
  }

  return {
    refusal: null,
    resetInMs: taken[0]?.spent.resetInMs ?? 0,
    rendre: once(async () => {
      const covered = await limiter.spend(allowance.key, allowance.budget);
      if (!covered.allowed) return;

      for (const { debit, spent } of taken) {
        // eslint-disable-next-line no-await-in-loop
        await limiter.giveBack(debit.key, debit.budget, spent);
      }
    }),
  };
}

/**
 * Le cas d'UN débit, sous la forme que quatre familles lisent (`allowed` plutôt
 * que `refusal`). Une chaîne d'un seul terme — aucune mécanique de plus.
 */
export async function spendUndoable(input: {
  readonly limiter: UndoableBudgetLimiter;
  readonly actorKey: string;
  readonly budget: RateLimitConfig;
  /** Ce qui BORNE le rendu : sans elle, un no-op deviendrait une lecture gratuite et sans plafond. */
  readonly allowance: RateLimitConfig;
}): Promise<UndoableBudget> {
  const { limiter, actorKey, budget, allowance } = input;

  const chain = await spendUndoableChain({
    limiter,
    debits: [{ key: actorKey, budget }],
    allowance: { key: actorKey, budget: allowance },
  });

  return { allowed: chain.refusal === null, resetInMs: chain.resetInMs, rendre: chain.rendre };
}
