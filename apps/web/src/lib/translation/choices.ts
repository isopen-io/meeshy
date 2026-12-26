import { useCallback } from 'react';
import { useStore } from 'zustand/react';
import { createStore, type StoreApi } from 'zustand/vanilla';

import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { standingTranslationChoice, type OfferedContent } from '@meeshy/shared/utils/translation-offer';
import { isTranslationRequestSettled } from '@meeshy/shared/utils/translation-request';
import { translationContentId, translationEntriesForContent, type TranslationEntries } from '@meeshy/shared/utils/translation-request-ledger';

import { pickDisplayLanguage } from '../view/display-language-pick';

import { translationRequestStore, type TranslationRequests } from './request-store';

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

/**
 * LE CHOIX QUI VAUT ENCORE (#26433) — la langue choisie sur un contenu, tant que
 * la loi `standingTranslationChoice` la tient ; `undefined` : les réglages
 * reprennent la main. Le texte et la marque la lisent ici tous les deux : une
 * demande qui échoue les ramène ensemble, et la marque ne propose jamais ce
 * qu'on lit déjà.
 */
export type ReadContent = OfferedContent & { readonly id: string; readonly editedAt?: string | number | Date | null | undefined };

export const standingLanguage = (content: ReadContent, chosen: string | undefined, entries: TranslationEntries): string | undefined =>
  chosen !== undefined && standingTranslationChoice({ content, chosen, requests: translationEntriesForContent(entries, content) }) !== null ? chosen : undefined;

export type StandingLanguageOf = (content: ReadContent) => string | undefined;

/** Hors d'un rendu : ce qui vaut à cet instant. */
export const standingLanguageOf: StandingLanguageOf = (content) =>
  standingLanguage(content, translationChoiceStore.getState().byContent.get(content.id), translationRequestStore.store.getState().entries);

const underWay = ({ entries }: TranslationRequests): string =>
  Object.keys(entries)
    .filter((key) => !isTranslationRequestSettled(entries[key]!.request.state))
    .sort()
    .join();

/** Pour un écran qui lit plusieurs contenus : une nouvelle identité quand un choix ou une demande change ce qui vaut. */
export function useStandingLanguageOf(): StandingLanguageOf {
  const chosen = useStore(translationChoiceStore, (state) => state.byContent);
  const awaited = useStore(translationRequestStore.store, underWay);
  return useCallback<StandingLanguageOf>((content) => standingLanguageOf(content), [chosen, awaited]);
}

/** Pour une rangée : elle ne se rend à nouveau que si SA version change. */
export function useStandingLanguage(content: ReadContent | undefined): string | undefined {
  const chosen = useStore(translationChoiceStore, (state) => (content === undefined ? undefined : state.byContent.get(content.id)));
  return useStore(translationRequestStore.store, ({ entries }) => (content === undefined ? undefined : standingLanguage(content, chosen, entries)));
}

/** Pour qui ne connaît que l'id d'un contenu : le choix tombe quand sa demande a échoué. */
export const standingLanguageOfId = (contentId: string): string | undefined => {
  const chosen = translationChoiceStore.getState().byContent.get(contentId);
  const hasFailed = Object.values(translationRequestStore.store.getState().entries).some(
    (entry) => entry.request.state === 'failed' && translationContentId(entry) === contentId && isSameLanguage(entry.request.targetLanguage, chosen),
  );
  return hasFailed ? undefined : chosen;
};
