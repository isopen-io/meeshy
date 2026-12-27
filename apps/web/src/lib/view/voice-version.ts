import { transcriptTranslationTracks } from '@meeshy/shared/types/attachment-audio';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import type { ShownTranslationAction } from '@meeshy/shared/utils/translation-suite';

import type { Message } from '@/lib/api/types';

import { servedMessageLanguage } from './message';
import { translatedKindOf } from './message-translation';

const hasTrackIn = (message: Message, language: string): boolean =>
  (message.attachments ?? []).some(({ translations }) => Object.keys(transcriptTranslationTracks(translations)).some((track) => isSameLanguage(track, language)));

/**
 * « ÉCOUTER » OU « VOIR » SOUS UN VOCAL (#26429, loi 7) — un vocal s'écoute quand la voix traduite existe ou qu'on la
 * demande. Une traduction qui n'a que sa transcription se lit : la marque garde « Voir », elle ne promet pas un son.
 */
export function listensToVersion(params: { readonly message: Message; readonly action: ShownTranslationAction; readonly chosen: string | undefined; readonly languages: readonly string[] }): boolean {
  const { message, action, chosen, languages } = params;
  if (translatedKindOf(message) !== 'voice') return false;
  if (action.action === 'show-original') return hasTrackIn(message, servedMessageLanguage({ message, chosen, languages }));
  return action.state === 'request' || hasTrackIn(message, action.language);
}
