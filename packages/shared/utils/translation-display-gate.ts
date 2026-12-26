import { isSameLanguage } from './language-normalize.js';
import {
  automaticLanguages,
  matchesTranslationDefaultRule,
  translationDisplayMode,
  type TranslatableContentKind,
  type TranslationDefaultRule,
} from './translation-display.js';

/**
 * LA PORTE D'AFFICHAGE (#26314, #26433) — les langues qu'un écran a le DROIT de
 * montrer sans geste, avant d'avoir un contenu en main.
 *
 * Les langues du lecteur restent entières : elles servent à proposer et à
 * composer. Ce qu'un écran AFFICHE descend cette liste-ci : vide, l'original ;
 * les langues du mode automatique quand la conversation ou le compte l'ont
 * voulu ; les mêmes, liées aux paires servies par le serveur (`rules`), quand
 * personne n'a choisi.
 *
 * Chaque client porte la liste jusqu'à ses résolveurs à sa façon (le web
 * l'annote, Swift et Kotlin bornent chaque rang) : ce que la loi fixe est ce
 * qu'un contenu y trouve ouvert, et dans quel ordre.
 *
 * Miroirs : Swift et Kotlin `ReaderPrism.displayed` ; vecteurs communs
 * `fixtures/reading-modes/translation-display-gate.vectors.json`.
 */
export type TranslationDisplayGate = {
  readonly languages: readonly string[];
  /** `null` : la liste vaut pour tout contenu. */
  readonly rules: readonly TranslationDefaultRule[] | null;
};

export type TranslationDisplayGateInput = {
  readonly accountDisplay?: unknown;
  readonly conversationDisplay?: unknown;
  readonly defaultRules?: readonly TranslationDefaultRule[] | null | undefined;
  readonly interfaceLanguage: string | null;
  readonly readerLanguages: readonly string[];
};

const CLOSED: TranslationDisplayGate = Object.freeze({ languages: Object.freeze([]), rules: null });

export function translationDisplayGate(input: TranslationDisplayGateInput): TranslationDisplayGate {
  const { mode } = translationDisplayMode(input);
  const rules = mode === 'rules' ? (input.defaultRules ?? []) : null;
  if (mode === 'original' || rules?.length === 0) return CLOSED;
  return { languages: automaticLanguages(input.interfaceLanguage, input.readerLanguages), rules };
}

type GatedContent = { readonly originalLanguage: string | null | undefined; readonly kind: TranslatableContentKind };

/** La langue d'origine garde son rang : un contenu écrit dans une langue du lecteur arrête la descente. */
export const isDisplayGateOpen = (
  { rules }: TranslationDisplayGate,
  { originalLanguage, kind, target }: GatedContent & { readonly target: string },
): boolean =>
  rules === null ||
  isSameLanguage(originalLanguage, target) ||
  matchesTranslationDefaultRule(rules, { source: originalLanguage, target, kind });

/** Les langues que ces réglages montrent d'eux-mêmes pour CE contenu, dans l'ordre. */
export const automaticContentLanguages = (settings: TranslationDisplayGateInput, content: GatedContent): readonly string[] => {
  const gate = translationDisplayGate(settings);
  return gate.languages.filter((target) => isDisplayGateOpen(gate, { ...content, target }));
};
