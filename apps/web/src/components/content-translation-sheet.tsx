import { useMemo } from 'react';

import { getLanguagesWithTranslation } from '@meeshy/shared/utils/languages';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { resolveTranslationEngine, type TranslationEngineDecision } from '@meeshy/shared/utils/translation-engine';
import { resolveTranslationSheet } from '@meeshy/shared/utils/translation-sheet';

import type { TranslatableContent } from '@/lib/feed/content-translation';
import { interfaceLanguageOf } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { writeAccountTranslationDisplay } from '@/lib/translation/account-setting';
import { reportIncorrectTranslation } from '@/lib/translation/quality';
import { spokenLanguageName } from '@/lib/view/language-name';
import { useTranslationSheetWords } from '@/lib/view/translation-sheet-words';
import type { ContentTranslation } from '@/lib/view/use-content-translation';
import { useIsAccountDisplayRead } from '@/lib/view/use-display-languages';

import { MeeshyTranslationSheet } from './kit/meeshy-translation-sheet';

const SERVER_LANGUAGES: readonly string[] = getLanguagesWithTranslation().map(({ code }) => code);

/** Rien à demander, sans refus à expliquer : la feuille ne propose que ce qui est déjà là. */
const ONLY_WHAT_IS_THERE: TranslationEngineDecision = { use: 'available' };

/** LA FEUILLE DE TRADUCTION D'UNE PUBLICATION OU D'UN COMMENTAIRE (#26315) — la même que celle d'un message (K58). */
export function ContentTranslationSheet({ content, translation, onDismiss }: { readonly content: TranslatableContent; readonly translation: ContentTranslation; readonly onDismiss: () => void }) {
  const { settings, displayed, entries, canRequest, hasAccount, show } = translation;
  const language = interfaceLanguageOf(settings.interfaceLanguage) ?? 'fr';
  const words = useTranslationSheetWords(language);
  const isOnline = useOnline();
  const isAccountRead = useIsAccountDisplayRead();
  const isTranslated = !isSameLanguage(displayed, content.originalLanguage);
  const sheet = useMemo(
    () => resolveTranslationSheet({
      originalLanguage: content.originalLanguage === '' ? null : content.originalLanguage,
      displayedLanguage: isTranslated ? displayed : null,
      availableLanguages: content.languages,
      requests: entries.map(({ request }) => request),
      interfaceLanguage: settings.interfaceLanguage,
      profileLanguages: settings.readerLanguages,
      supportedLanguages: SERVER_LANGUAGES,
      engine: canRequest
        ? resolveTranslationEngine({ available: false, automatic: false, encryptionMode: null, isProtected: false, isDeleted: false, device: 'unsupported', isOnline })
        : ONLY_WHAT_IS_THERE,
      transcript: 'none',
      setting: isAccountRead ? { scope: 'account', hasAccount, accountDisplay: settings.accountDisplay } : null,
    }),
    [content, isTranslated, displayed, entries, settings, canRequest, hasAccount, isOnline, isAccountRead],
  );

  if (words === null) return null;
  const { setting } = sheet;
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
      onSettingChange={setting?.scope === 'account' ? () => void writeAccountTranslationDisplay(setting.writes, language) : undefined}
      isSettingDisabled={!isOnline}
      onReport={
        isTranslated
          ? () => {
              reportIncorrectTranslation({ contentId: content.id, kind: content.kind, originalLanguage: content.originalLanguage, language: displayed });
              onDismiss();
            }
          : undefined
      }
    />
  );
}
