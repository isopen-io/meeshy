import { normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import { getLanguageFlag, isSupportedLanguage } from '@meeshy/shared/utils/languages';
import type { TranslationAction } from '@meeshy/shared/utils/translation-display';
import type { ShownTranslationAction } from '@meeshy/shared/utils/translation-suite';

import type { MeeshyTranslationMarkStatus } from '@/components/kit/meeshy-translation-mark-recipe';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { spokenLanguageName } from './language-name';

type Translating = Extract<TranslationAction, { readonly action: 'translate' }>;

/** Ce qui court se nomme par son étape quand elle a un mot à elle : la transcription, puis la voix d'un vocal. */
const runningWord = (language: InterfaceLanguage, stage: Translating['stage']): string => {
  if (stage === 'transcription') return translate(language, 'translation.action.transcribing');
  if (stage === 'voice') return translate(language, 'translation.action.voicing');
  return translate(language, 'translation.action.pending');
};

const WORDS: Readonly<Record<Translating['state'], (language: InterfaceLanguage, action: Translating) => string>> = {
  ready: (language, action) => translate(language, 'translation.action.see', { language: spokenLanguageName(action.language) }),
  request: (language, action) => translate(language, 'translation.action.see', { language: spokenLanguageName(action.language) }),
  pending: (language, action) => runningWord(language, action.stage),
  waiting: (language) => translate(language, 'translation.action.waiting'),
  failed: (language) => translate(language, 'translation.action.retry'),
  unavailable: (language, action) => translate(language, 'translation.action.unavailable', { language: spokenLanguageName(action.language) }),
};

const showWord = (language: InterfaceLanguage, action: Translating, listens: boolean): string =>
  listens && (action.state === 'ready' || action.state === 'request')
    ? translate(language, 'translation.action.listen', { language: spokenLanguageName(action.language) })
    : WORDS[action.state](language, action);

/**
 * Les mots de la marque de traduction (K51), les mêmes sous un message, une publication et un commentaire.
 * `listens` : ce que le geste donne s'écoute (#26429), la marque dit « Écouter » au lieu de « Voir ».
 */
export const translationMarkWords = (language: InterfaceLanguage, action: ShownTranslationAction, chosen?: string, listens = false) => ({
  translated: translate(language, 'translation.action.translated'),
  original: translate(language, 'translation.action.source'),
  showOriginal: translate(language, listens ? 'translation.action.listenOriginal' : 'translation.action.original'),
  showTranslation: action.action === 'translate' ? showWord(language, action, listens) : '',
  /* Traduit, la marque ne propose plus que l'original : la langue montrée est celle qu'on vient de choisir. */
  saidTranslation: translate(language, 'translation.action.said', { language: spokenLanguageName(action.action === 'translate' ? action.language : (chosen ?? '')) }),
  saidOriginal: translate(language, 'translation.action.saidOriginal'),
});

const STATUSES: Readonly<Record<Translating['state'], MeeshyTranslationMarkStatus | undefined>> = {
  ready: undefined,
  request: undefined,
  pending: 'pending',
  waiting: 'waiting',
  failed: 'failed',
  unavailable: 'unavailable',
};

/** Ce que la marque du kit reçoit d'une action de la loi : sa version, ses mots, son état et sa mesure. */
export const translationMarkOf = (language: InterfaceLanguage, action: ShownTranslationAction, chosen?: string, listens = false) => ({
  lang: language,
  chosen,
  isShowingOriginal: action.action === 'translate',
  words: translationMarkWords(language, action, chosen, listens),
  status: action.action === 'translate' ? STATUSES[action.state] : undefined,
  progress: action.action === 'translate' ? action.progress : undefined,
});

/**
 * Ce que la marque montre dans une conversation (#26779) : le drapeau de la langue que le toucher donne, celle qu'il
 * propose ou celle d'origine. Une langue sans drapeau se montre par son code court. Absent : la langue est inconnue, la
 * marque garde sa phrase.
 */
export const translationMarkFlag = (action: ShownTranslationAction, originalLanguage: string): string | undefined => {
  const code = normalizeLanguageForDedup(action.action === 'translate' ? action.language : originalLanguage).trim();
  if (code === '') return undefined;
  return isSupportedLanguage(code) ? getLanguageFlag(code) : code.toUpperCase();
};

/** `language` nul : l'original. */
export type TranslationMarkTap = { readonly does: 'show'; readonly language: string | null } | { readonly does: 'explore' } | { readonly does: 'nothing' };

type TapKind = TranslationMarkTap['does'];

const TAPS: Readonly<Record<Translating['state'], TapKind>> = {
  ready: 'show',
  request: 'show',
  pending: 'nothing',
  waiting: 'nothing',
  failed: 'show',
  unavailable: 'explore',
};

/**
 * Ce que fait un toucher sur la marque (#26426). Une demande qui court ou qui attend le réseau ne
 * repart jamais d'un toucher ; un échec qui se retente se redemande ; un échec définitif ouvre la
 * feuille, où se lisent la raison et les autres langues.
 */
export const translationMarkTap = (action: ShownTranslationAction): TranslationMarkTap => {
  if (action.action === 'show-original') return { does: 'show', language: null };
  const does = TAPS[action.state];
  return does === 'show' ? { does, language: action.language } : { does };
};
