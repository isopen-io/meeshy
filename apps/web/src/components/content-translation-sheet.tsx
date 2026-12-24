import { useMemo } from 'react';

import { getLanguagesWithTranslation } from '@meeshy/shared/utils/languages';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { resolveTranslationEngine, type TranslationEngineDecision } from '@meeshy/shared/utils/translation-engine';
import { resolveTranslationSheet } from '@meeshy/shared/utils/translation-sheet';

import { served } from '@/lib/api/prism';
import { chosenLanguages, type TranslatableContent } from '@/lib/feed/content-translation';
import { interfaceLanguageOf } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { displayPrism } from '@/lib/view/display-prism';
import { spokenLanguageName } from '@/lib/view/language-name';
import { useTranslationSheetWords } from '@/lib/view/translation-sheet-words';
import type { ContentTranslation } from '@/lib/view/use-content-translation';

import { MeeshyTranslationSheet } from './kit/meeshy-translation-sheet';

const SERVER_LANGUAGES: readonly string[] = getLanguagesWithTranslation().map(({ code }) => code);

/** Rien à demander, sans refus à expliquer : la feuille ne propose que ce qui est déjà là. */
const ONLY_WHAT_IS_THERE: TranslationEngineDecision = { use: 'available' };

const servedLanguageOf = (content: TranslatableContent, languages: readonly string[]): string =>
  served({
    preferredLanguages: languages,
    originalLanguage: content.originalLanguage,
    translations: Object.fromEntries(content.languages.map((language) => [language, language])),
    original: content.originalLanguage,
    ...(content.kind === 'comment' ? { kind: 'comment' as const } : { kind: 'post' as const }),
  }).language;

/** LA FEUILLE DE TRADUCTION D'UNE PUBLICATION OU D'UN COMMENTAIRE (#26315) — la même que celle d'un message (K58). */
export function ContentTranslationSheet({ content, translation, onDismiss }: { readonly content: TranslatableContent; readonly translation: ContentTranslation; readonly onDismiss: () => void }) {
  const { settings, chosen, entries, canRequest, show } = translation;
  const words = useTranslationSheetWords(interfaceLanguageOf(settings.interfaceLanguage) ?? 'fr');
  const isOnline = useOnline();
  const sheet = useMemo(() => {
    const displayed = servedLanguageOf(content, chosenLanguages(chosen, content.originalLanguage, displayPrism(settings)));
    return resolveTranslationSheet({
      originalLanguage: content.originalLanguage === '' ? null : content.originalLanguage,
      displayedLanguage: isSameLanguage(displayed, content.originalLanguage) ? null : displayed,
      availableLanguages: content.languages,
      requests: entries.map(({ request }) => request),
      interfaceLanguage: settings.interfaceLanguage,
      profileLanguages: settings.readerLanguages,
      supportedLanguages: SERVER_LANGUAGES,
      engine: canRequest
        ? resolveTranslationEngine({ available: false, automatic: false, encryptionMode: null, isProtected: false, isDeleted: false, device: 'unsupported', isOnline })
        : ONLY_WHAT_IS_THERE,
      transcript: 'none',
    });
  }, [content, chosen, entries, settings, canRequest, isOnline]);

  if (words === null) return null;
  return (
    <MeeshyTranslationSheet
      open
      onDismiss={onDismiss}
      sheet={sheet}
      words={words}
      languageName={spokenLanguageName}
      onDisplay={(next) => {
        show(next ?? content.originalLanguage);
        onDismiss();
      }}
      onRequest={show}
    />
  );
}
