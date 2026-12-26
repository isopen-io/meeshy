import { useCallback } from 'react';
import { useStore } from 'zustand/react';

import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { standingTranslationChoice } from '@meeshy/shared/utils/translation-offer';
import { isTranslationRequestSettled } from '@meeshy/shared/utils/translation-request';
import { translationContentId, translationEntriesForContent, type TranslationEntries } from '@meeshy/shared/utils/translation-request-ledger';

import { choiceJudgeStore, translationChoiceStore, type ReadContent } from './choices';
import { translationRequestStore, type TranslationRequests } from './request-store';

/**
 * LE CHOIX QUI VAUT ENCORE (#26433) — la langue choisie sur un contenu, tant que
 * la loi `standingTranslationChoice` la tient ; `undefined` : les réglages
 * reprennent la main. Le texte et la marque la lisent ici tous les deux : une
 * demande qui échoue les ramène ensemble, et la marque ne propose jamais ce
 * qu'on lit déjà.
 */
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

const plugJudge = ({ entries }: TranslationRequests): void =>
  choiceJudgeStore.setState({ judge: (content, chosen) => standingLanguage(content, chosen, entries) });

plugJudge(translationRequestStore.store.getState());
translationRequestStore.store.subscribe(plugJudge);
