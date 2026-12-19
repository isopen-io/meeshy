import { POLL_LIMITS } from '@meeshy/shared/types/poll-limits';

/**
 * LES LOIS PURES DU SONDAGE À L'ÉCRAN (#12639) — la part d'une option, le
 * choix que produit un toucher, l'état ouvert ou clos, et ce que le composeur
 * peut envoyer. Les bornes sont celles de la passerelle (`POLL_LIMITS`, #12638) :
 * un brouillon que le serveur refuserait ne s'envoie pas.
 */

/** La part d'une option parmi les votants, en pour cent arrondi ; aucun votant ⇒ 0. */
export const pollShare = (votes: number, totalVoters: number): number => (totalVoters <= 0 ? 0 : Math.round((votes * 100) / totalVoters));

/** La part dite dans la langue de l'interface (« 33 % », « 33% », « ٣٣٪ »). */
export const pollPercent = (share: number, language: string): string => new Intl.NumberFormat(language, { style: 'percent' }).format(share / 100);

/** Choix unique : l'option touchée remplace le choix, retouchée elle le retire. Choix multiple : elle se coche ou se décoche. */
export function toggleChoice(current: readonly string[], optionId: string, multiple: boolean): readonly string[] {
  const chosen = current.includes(optionId);
  if (!multiple) return chosen ? [] : [optionId];
  return chosen ? current.filter((id) => id !== optionId) : [...current, optionId];
}

export const pollIsOpen = (poll: { readonly closedAt: string | null; readonly closesAt: string | null }, now: Date): boolean =>
  poll.closedAt === null && (poll.closesAt === null || new Date(poll.closesAt).getTime() > now.getTime());

export type PollDraftVerdict = {
  readonly ready: boolean;
  readonly duplicate: boolean;
  readonly question: string;
  readonly options: readonly string[];
};

/** Le brouillon nettoyé (options vides retirées) et s'il partirait : question, 2 à 10 options distinctes, bornes de longueur. */
export function pollDraftVerdict(draft: { readonly question: string; readonly options: readonly string[] }): PollDraftVerdict {
  const question = draft.question.trim();
  const options = draft.options.map((option) => option.trim()).filter((option) => option.length > 0);
  const duplicate = new Set(options.map((option) => option.toLocaleLowerCase())).size !== options.length;
  const ready =
    question.length > 0 &&
    question.length <= POLL_LIMITS.questionMaxLength &&
    options.length >= POLL_LIMITS.minOptions &&
    options.length <= POLL_LIMITS.maxOptions &&
    options.every((option) => option.length <= POLL_LIMITS.optionMaxLength) &&
    !duplicate;
  return { ready, duplicate, question, options };
}
