import { transcriptTranslationTexts, transcriptTranslationTracks } from '@meeshy/shared/types/attachment-audio';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import type { TranslationAction } from '@meeshy/shared/utils/translation-display';
import type { ShownTranslationAction } from '@meeshy/shared/utils/translation-suite';
import { voiceFlagsOffer, voiceLanguages } from '@meeshy/shared/utils/voice-transcript';

import type { Attachment, Message } from '@/lib/api/types';

import { kindOf, servedMessageLanguage } from './message';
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

/**
 * Les drapeaux du lecteur d'un vocal (#26780). Une piste sans son texte n'est pas offerte : la piste suit le texte servi
 * (`resolveAudioTrack`), la choisir ne ferait rien.
 */
export function voiceFlagsOf(piece: { readonly transcription: Attachment['transcription']; readonly translations: Attachment['translations'] }, fallbackLanguage: string): readonly string[] {
  const { transcription, translations } = piece;
  const texts = transcriptTranslationTexts(translations);
  return voiceLanguages({ origin: transcription?.language ?? fallbackLanguage, tracks: Object.keys(transcriptTranslationTracks(translations)).filter((code) => code in texts) });
}

/** Sous un vocal, un drapeau du lecteur fait déjà ce que ferait la marque : elle s'efface (`voiceFlagsOffer`, #26779). Un vocal accompagné d'un texte garde la sienne. */
export function isOfferedByVoiceFlags(params: { readonly message: Message; readonly action: TranslationAction; readonly chosen: string | undefined; readonly languages: readonly string[] }): boolean {
  const { message, action, chosen, languages } = params;
  if (action.action === 'none' || translatedKindOf(message) !== 'voice') return false;
  const heard = servedMessageLanguage({ message, chosen, languages });
  return (message.attachments ?? []).some((piece) => kindOf(piece) === 'audio' && voiceFlagsOffer({ action, heard, languages: voiceFlagsOf({ transcription: piece.transcription, translations: piece.translations }, message.originalLanguage) }));
}
