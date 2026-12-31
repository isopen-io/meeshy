import { normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import { getLanguageInfo, isSupportedLanguage } from '@meeshy/shared/utils/languages';

/** Le drapeau d'une langue ; sans drapeau connu, son code court (« XYZ »). */
export function languageFlag(code: string): { readonly text: string; readonly isCode: boolean } {
  const key = normalizeLanguageForDedup(code);
  return isSupportedLanguage(key) ? { text: getLanguageInfo(key).flag, isCode: false } : { text: key.toUpperCase(), isCode: true };
}
