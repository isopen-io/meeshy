import type { TranslationAction } from '@meeshy/shared/utils/translation-display';

import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { spokenLanguageName } from './language-name';

/** Les mots de la marque de traduction (K51), les mêmes sous un message, une publication et un commentaire. */
export const translationMarkWords = (language: InterfaceLanguage, action: Exclude<TranslationAction, { readonly action: 'none' }>) => ({
  translated: translate(language, 'translation.action.translated'),
  original: translate(language, 'translation.action.source'),
  showOriginal: translate(language, 'translation.action.original'),
  showTranslation:
    action.action !== 'translate'
      ? ''
      : action.state === 'pending'
        ? translate(language, 'translation.action.pending')
        : translate(language, 'translation.action.see', { language: spokenLanguageName(action.language) }),
});
