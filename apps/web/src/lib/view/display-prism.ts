import {
  automaticLanguages,
  matchesTranslationDefaultRule,
  translationDisplayMode,
  type TranslationDefaultRule,
} from '@meeshy/shared/utils/translation-display';

import { limitPrism } from '@/lib/api/prism';

/**
 * LA PORTE D'AFFICHAGE (#26314) — les langues que l'écran a le DROIT de montrer
 * sans geste, dérivées de la loi partagée `translation-display`.
 *
 * Le Prisme du lecteur (`useReaderLanguages`) reste entier : il sert à proposer
 * des langues et à composer. Ce qu'un écran AFFICHE descend cette liste-ci :
 * - vide : l'original (`served` rend l'original sur une liste vide) ;
 * - les langues du mode automatique, quand la conversation ou le compte l'ont voulu ;
 * - les mêmes, liées aux paires servies par le serveur, quand personne n'a choisi :
 *   `served` ne retient alors qu'une traduction dont la paire est ouverte.
 */
export const ORIGINAL_ONLY: readonly string[] = Object.freeze([]);

export type DisplayPrismInput = {
  readonly accountDisplay?: unknown;
  readonly conversationDisplay?: unknown;
  readonly defaultRules?: readonly TranslationDefaultRule[] | null | undefined;
  readonly interfaceLanguage: string;
  readonly readerLanguages: readonly string[];
};

export function displayPrism(input: DisplayPrismInput): readonly string[] {
  const { mode } = translationDisplayMode(input);
  if (mode === 'original') return ORIGINAL_ONLY;
  if (mode === 'translated') return automaticLanguages(input.interfaceLanguage, input.readerLanguages);
  const rules = input.defaultRules ?? [];
  if (rules.length === 0) return ORIGINAL_ONLY;
  return limitPrism(automaticLanguages(input.interfaceLanguage, input.readerLanguages), ({ originalLanguage, target, kind }) =>
    matchesTranslationDefaultRule(rules, { source: originalLanguage, target, kind }),
  );
}
