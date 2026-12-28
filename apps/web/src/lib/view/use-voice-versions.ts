import { useCallback, useContext, useMemo } from 'react';

import { transcriptTranslationTexts, transcriptTranslationTracks } from '@meeshy/shared/types/attachment-audio';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { voiceLanguages } from '@meeshy/shared/utils/voice-transcript';

import type { Attachment, Message } from '@/lib/api/types';

import { dropCarriedAudio, type CarriedPlayback } from './audio-carry';
import { MessageTranslationContext } from './message-translation';

const NONE: readonly string[] = [];

/**
 * LES LANGUES D'UN VOCAL DU FIL (#26780), et le geste qui en choisit une : le
 * choix du message, le même que sa marque de traduction, qui tient ensemble le
 * texte et la piste. Une piste sans son texte n'est pas offerte : la piste suit
 * le texte servi (`resolveAudioTrack`), la choisir ne ferait rien. Hors du fil,
 * personne ne tient ce choix : aucune langue.
 */
export function useVoiceVersions(params: {
  readonly attachment: Pick<Attachment, 'transcription' | 'translations'>;
  readonly fallbackLanguage: string;
  readonly message: Message | undefined;
  /** Le mini-lecteur, quand il joue ce vocal : il garderait l'ancienne langue. */
  readonly carried: CarriedPlayback | null;
}): { readonly languages: readonly string[]; readonly listenIn: (code: string) => void } {
  const { attachment, fallbackLanguage, message, carried } = params;
  const host = useContext(MessageTranslationContext);
  const isChoosable = host !== null && message !== undefined;
  const { transcription, translations } = attachment;
  const languages = useMemo(() => {
    if (!isChoosable) return NONE;
    const texts = transcriptTranslationTexts(translations);
    return voiceLanguages({ origin: transcription?.language ?? fallbackLanguage, tracks: Object.keys(transcriptTranslationTracks(translations)).filter((code) => code in texts) });
  }, [isChoosable, transcription, translations, fallbackLanguage]);
  const listenIn = useCallback(
    (code: string): void => {
      if (host === null || message === undefined) return;
      if (carried !== null && !isSameLanguage(carried.trackLanguage, code)) dropCarriedAudio();
      host.show(message, code);
    },
    [host, message, carried],
  );
  return { languages, listenIn };
}
