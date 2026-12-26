import { useMemo, useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';

import type { TranslationDefaultRule } from '@meeshy/shared/utils/translation-display';
import type { TranslationOfferSettings } from '@meeshy/shared/utils/translation-offer';

import { APP_PREFERENCES_QUERY_KEY, TRANSLATION_RULES_QUERY_KEY } from '@/lib/api/me-keys';
import { appQueryClient } from '@/lib/api/query-client';
import { translationChoiceStore } from '@/lib/translation/choices';
import { currentInterfaceLanguage, subscribeInterfaceLanguage } from '@/lib/interface-language';

import { displayPrism } from './display-prism';
import { useReaderLanguages } from './use-reader';

const subscribeCache = (listener: () => void): (() => void) => appQueryClient.getQueryCache().subscribe(listener);
export const accountDisplay = (): unknown =>
  appQueryClient.getQueryData<{ readonly translationDisplay?: unknown }>(APP_PREFERENCES_QUERY_KEY)?.translationDisplay;
/** Le réglage du compte est-il lu ? Avant, « personne n'a choisi » serait une supposition : aucun interrupteur ne la montre (#26428). */
const isAccountRead = (): boolean => appQueryClient.getQueryData(APP_PREFERENCES_QUERY_KEY) !== undefined;
export const useIsAccountDisplayRead = (): boolean => useSyncExternalStore(subscribeCache, isAccountRead, isAccountRead);
export const defaultRules = (): readonly TranslationDefaultRule[] | undefined => appQueryClient.getQueryData(TRANSLATION_RULES_QUERY_KEY);

/** Les réglages d'affichage de la personne, tels que la loi les attend ; l'objet garde son identité tant que rien ne change. */
export function useTranslationSettings(conversationDisplay?: unknown): TranslationOfferSettings {
  const { languages: readerLanguages } = useReaderLanguages();
  const interfaceLanguage = useSyncExternalStore(subscribeInterfaceLanguage, currentInterfaceLanguage, currentInterfaceLanguage);
  const account = useSyncExternalStore(subscribeCache, accountDisplay, accountDisplay);
  const rules = useSyncExternalStore(subscribeCache, defaultRules, defaultRules);
  return useMemo(
    () => ({ accountDisplay: account, conversationDisplay, defaultRules: rules ?? null, interfaceLanguage, readerLanguages }),
    [account, conversationDisplay, rules, interfaceLanguage, readerLanguages],
  );
}

/**
 * CE QUE L'ÉCRAN A LE DROIT DE MONTRER (#26314) — le site UNIQUE qui abonne un
 * écran à la porte d'affichage. `useReaderLanguages` dit ce que la personne lit ;
 * ceci dit ce qu'on lui montre sans qu'elle le demande.
 *
 * Les réglages et les paires sont LUS dans le cache de requêtes, jamais demandés
 * d'ici : l'écran se peint tout de suite, sur l'original tant que rien n'est connu.
 * La liste rendue garde son identité tant que rien ne change.
 */
export function useDisplayPrism(): (conversationDisplay?: unknown) => readonly string[] {
  const settings = useTranslationSettings();
  return useMemo(() => {
    const known = new Map<unknown, readonly string[]>();
    return (conversationDisplay?: unknown) => {
      const kept = known.get(conversationDisplay);
      if (kept !== undefined) return kept;
      const languages = displayPrism({ ...settings, conversationDisplay });
      known.set(conversationDisplay, languages);
      return languages;
    };
  }, [settings]);
}

export const useDisplayLanguages = (conversationDisplay?: unknown): readonly string[] => useDisplayPrism()(conversationDisplay);

/** La version choisie contenu par contenu (#26315) — remise à `resolveFeedCardModel`, qui la descend partout où la carte se lit. */
export const useContentChoices = (): ReadonlyMap<string, string> => useStore(translationChoiceStore, (state) => state.byContent);
