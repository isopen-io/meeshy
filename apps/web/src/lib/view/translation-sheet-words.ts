import { useEffect, useMemo, useState } from 'react';

import type { MeeshyTranslationSheetWords } from '@/components/kit/meeshy-translation-sheet';
import {
  isTranslationSheetCatalogLoaded,
  loadTranslationSheetCatalog,
  translateTranslationSheet,
  type TranslationSheetCatalogKey,
} from '@/lib/i18n-translation-sheet-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/** Les phrases de la feuille, une fois le catalogue de `language` chargé. */
export function translationSheetWords(language: InterfaceLanguage): MeeshyTranslationSheetWords {
  const say = (key: TranslationSheetCatalogKey) => translateTranslationSheet(language, key);
  const naming = (key: TranslationSheetCatalogKey) => (name: string) => say(key).replace('{language}', () => name);
  return {
    title: say('translation_sheet.title'),
    close: say('translation_sheet.close'),
    original: say('translation_sheet.original'),
    available: say('translation_sheet.available'),
    running: say('translation_sheet.running'),
    others: say('translation_sheet.others'),
    allLanguages: say('translation_sheet.allLanguages'),
    search: say('translation_sheet.search'),
    clearSearch: say('translation_sheet.clearSearch'),
    noResult: say('translation_sheet.noResult'),
    retry: say('translation_sheet.retry'),
    retryIn: naming('translation_sheet.retryIn'),
    translateInto: naming('translation_sheet.translateInto'),
    alwaysTranslateConversation: say('translation_sheet.setting.conversation'),
    translateAutomaticallyInto: naming('translation_sheet.setting.account'),
    partial: say('translation_sheet.partial'),
    loading: say('translation_sheet.loading'),
    transcribe: say('translation_sheet.transcribe'),
    correctSpokenLanguage: say('translation_sheet.correctSpokenLanguage'),
    report: say('translation_sheet.report'),
    progress: (percent) => say('translation_sheet.progress').replace('{percent}', new Intl.NumberFormat(language).format(percent)),
    stage: {
      transcription: say('translation_sheet.stage.transcription'),
      text: say('translation_sheet.stage.text'),
      voice: say('translation_sheet.stage.voice'),
    },
    failure: (code) => (code === null || code === 'unavailable' || code === 'rejected' ? say('translation_sheet.failure.generic') : say(`translation_sheet.failure.${code}`)),
    refusal: {
      deleted: say('translation_sheet.refusal.deleted'),
      protected: say('translation_sheet.refusal.protected'),
      encrypted: say('translation_sheet.refusal.encrypted'),
      offline: say('translation_sheet.refusal.offline'),
    },
    privacy: {
      'on-device': say('translation_sheet.privacy.on-device'),
      'meeshy-server': say('translation_sheet.privacy.meeshy-server'),
    },
  };
}

/** Les phrases de la traduction sont-elles là ? Demandées dès que `isNeeded`. */
export function useTranslationSheetCatalog(language: InterfaceLanguage, isNeeded = true): boolean {
  const [, setLoadedLanguage] = useState<InterfaceLanguage | null>(null);
  const isLoaded = isTranslationSheetCatalogLoaded(language);
  useEffect(() => {
    if (isLoaded || !isNeeded) return undefined;
    let isCurrent = true;
    loadTranslationSheetCatalog(language).then(
      () => {
        if (isCurrent) setLoadedLanguage(language);
      },
      () => undefined,
    );
    return () => {
      isCurrent = false;
    };
  }, [isLoaded, isNeeded, language]);
  return isLoaded;
}

/** `null` tant que le catalogue arrive : l'hôte n'ouvre la feuille qu'avec ses phrases. */
export function useTranslationSheetWords(language: InterfaceLanguage): MeeshyTranslationSheetWords | null {
  const isLoaded = useTranslationSheetCatalog(language);
  return useMemo(() => (isLoaded ? translationSheetWords(language) : null), [isLoaded, language]);
}
