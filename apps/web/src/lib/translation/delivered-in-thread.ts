import { transcriptTranslationTexts, transcriptTranslationTracks } from '@meeshy/shared/types/attachment-audio';
import type { TranslationRequest } from '@meeshy/shared/types/translation-request';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';

import type { Message } from '../api/types';
import { kindOf, translationsOf } from '../view/message';

/**
 * CE QU'UNE DEMANDE ABOUTIE A PRODUIT EST-IL DÉJÀ DANS LE MESSAGE ? (#26651) —
 * le texte par `message:translation`, la transcription et la voix d'un vocal
 * par `message:attachment-updated`. Chaque pièce se lit chez elle : un texte
 * traduit ne dit rien de la piste.
 */
export function holdsTranslation(message: Message, { targetLanguage, stages }: TranslationRequest): boolean {
  const names = (languages: readonly string[]): boolean => languages.some((language) => isSameLanguage(language, targetLanguage));
  const isWritten = (message.content ?? '').trim() !== '';
  const isSpoken = stages.some(({ kind, state }) => kind === 'voice' && state === 'ready');
  const recordings = (message.attachments ?? []).filter((attachment) => kindOf(attachment) === 'audio');
  if (!isWritten && recordings.length === 0) return false;
  return (
    (!isWritten || names(translationsOf(message).map(({ language }) => language))) &&
    recordings.every(
      ({ translations }) => names(Object.keys(transcriptTranslationTexts(translations))) && (!isSpoken || names(Object.keys(transcriptTranslationTracks(translations)))),
    )
  );
}
