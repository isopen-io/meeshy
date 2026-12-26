import { useStore } from 'zustand/react';
import { createStore, type StoreApi } from 'zustand/vanilla';

import type { OfferedContent } from '@meeshy/shared/utils/translation-offer';

import { pickDisplayLanguage } from '../view/display-language-pick';

/**
 * LA VERSION QU'ON A CHOISIE DE LIRE (#26314), contenu par contenu — la langue
 * demandée, ou celle d'origine pour « Voir l'original ». Elle passe avant tout
 * réglage. En mémoire seulement : elle suit la personne d'un écran à l'autre
 * tant que l'app est ouverte, et disparaît au changement de compte.
 */
export type TranslationChoices = { readonly byContent: ReadonlyMap<string, string> };

const NONE: ReadonlyMap<string, string> = new Map();

export const createTranslationChoiceStore = (): StoreApi<TranslationChoices> => createStore<TranslationChoices>(() => ({ byContent: NONE }));

export const translationChoiceStore = createTranslationChoiceStore();

/** Toucher la langue déjà choisie l'efface ; `members` porte la suite dont on touche le pied. */
export const toggleContentLanguage = (
  pick: { readonly contentId: string; readonly language: string; readonly members?: readonly string[] | undefined },
  store = translationChoiceStore,
): void =>
  store.setState(({ byContent }) => ({
    byContent: pickDisplayLanguage(byContent, { messageId: pick.contentId, code: pick.language, ...(pick.members === undefined ? {} : { members: pick.members }) }),
  }));

/** Choisir une version, sans bascule : rechoisir la même ne change rien. */
export const chooseContentLanguage = (contentId: string, language: string, store = translationChoiceStore): void =>
  store.setState(({ byContent }) => (byContent.get(contentId) === language ? { byContent } : { byContent: new Map([...byContent, [contentId, language]]) }));

export const clearTranslationChoices = (store = translationChoiceStore): void => store.setState({ byContent: NONE });

export type ReadContent = OfferedContent & { readonly id: string; readonly editedAt?: string | number | Date | null | undefined };

/** Ce choix vaut-il encore ? Sans demande connue sur l'appareil, oui. */
export type ChoiceJudge = (content: ReadContent, chosen: string | undefined) => string | undefined;

/** `standing-language` y branche la loi en se chargeant, avec le registre des demandes : au premier geste, jamais avant. */
export const choiceJudgeStore = createStore<{ readonly judge: ChoiceJudge }>(() => ({ judge: (_content, chosen) => chosen }));

/** LA VERSION À LIRE, pour un écran qui s'ouvre avant tout geste de traduction (une story, #25632). */
export function useJudgedLanguage(content: ReadContent | undefined): string | undefined {
  const chosen = useStore(translationChoiceStore, (state) => (content === undefined ? undefined : state.byContent.get(content.id)));
  return useStore(choiceJudgeStore, ({ judge }) => (content === undefined ? undefined : judge(content, chosen)));
}
