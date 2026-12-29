import { useCallback, useState } from 'react';

import { attachmentSrc } from '@/lib/api/media-url';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { coordinateNativeMedia } from '@/lib/view/native-media-coordination';
import type { UnreadVoice } from '@/lib/view/unread-below';
import { useElementPlayback } from '@/lib/view/use-element-playback';

import { MeeshyAudioPlayRing, meeshyAudioPlayRingPhaseOf } from './kit/meeshy-audio-play-ring';

/**
 * LE VOCAL NON LU S'ÉCOUTE DEPUIS LA PASTILLE (#21803, iOS `onPlayAudio` de
 * `ConversationScrollControlsView`) : l'anneau du kit sur un `<audio>` caché, qui entre au
 * coordinateur — lancer ce vocal arrête celui de la bulle, et l'inverse. L'anneau est le
 * FRÈRE du bouton de retour, jamais son enfant : deux gestes, deux cibles.
 */
export function ThreadScrollVoice({ voice, language }: { readonly voice: UnreadVoice; readonly language: InterfaceLanguage }) {
  const [element, setElement] = useState<HTMLAudioElement | null>(null);
  const bind = useCallback((next: HTMLAudioElement | null) => {
    coordinateNativeMedia(next);
    setElement(next);
  }, []);
  const { isPlaying, waiting, failed, progress, toggle } = useElementPlayback(element, voice.durationSeconds);
  return (
    <span data-scroll-voice={voice.id} className="grid shrink-0 place-items-center">
      <audio ref={bind} src={attachmentSrc(voice.src)} preload="none" className="hidden" />
      <MeeshyAudioPlayRing
        media={element}
        isPlaying={isPlaying}
        progress={progress}
        fallbackDuration={voice.durationSeconds}
        phase={meeshyAudioPlayRingPhaseOf({ failed, waiting, isPlaying })}
        size="compact"
        surface="ink"
        tint="var(--accent-ink, var(--color-ios-on-brand))"
        toggleLabel={translate(language, failed ? 'media.playback.failed' : isPlaying ? 'media.audio.pause' : 'media.audio.play')}
        progressLabel={translate(language, 'media.audio.position')}
        onToggle={toggle}
      />
    </span>
  );
}
