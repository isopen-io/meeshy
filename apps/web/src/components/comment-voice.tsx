import { Fragment, useEffect, useMemo, useState } from 'react';

import type { FeedMedia } from '@/lib/api/feed-pages';
import { attachmentSrc } from '@/lib/api/media-url';
import { transcriptionTextOf } from '@/lib/api/prism';
import { servedCommentVoice } from '@/lib/comments/comment-prism';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { TRANSCRIPT_TEXT_OPACITY } from '@/lib/reading-mode/metrics';
import { KARAOKE_STYLE } from '@/lib/view/karaoke-style';
import { KARAOKE_TONE_MS, karaokeSegments, karaokeTone, segmentSeekTarget } from '@/lib/view/transcript-karaoke';
import { useElementPlayback } from '@/lib/view/use-element-playback';
import { useKaraokeIndex } from '@/lib/view/use-karaoke';
import { ON_DEMAND_STALL_MS } from '@/lib/view/use-audio-on-demand';

import { CompactAudioPlayer } from './compact-audio-player';
import { VoiceTranscribeZone } from './voice-bubble-parts';

const NO_PRISM: readonly string[] = [];

/** Un commentaire n'a pas d'accent de conversation : la zone « Transcrire » prend celui de la marque. */
const BRAND_ACCENT = { ['--accent' as string]: 'var(--color-ios-brand)' };

type TranscribeAsk = 'idle' | 'busy' | 'failed';

/**
 * « TRANSCRIRE » (#24200) — la zone du vocal d'un message, sous un vocal de
 * commentaire resté sans transcription. La demande attend que la pièce porte
 * le résultat (`comment:media-updated`) ; un refus le dit, et un silence plus
 * long que `ON_DEMAND_STALL_MS` rend la zone, pour qu'elle se refasse.
 */
function useTranscribeAsk(transcribed: boolean, onTranscribe: (() => Promise<boolean>) | undefined) {
  const [ask, setAsk] = useState<TranscribeAsk>('idle');
  useEffect(() => {
    if (ask !== 'busy' || transcribed) return undefined;
    const timer = setTimeout(() => setAsk('idle'), ON_DEMAND_STALL_MS);
    return () => clearTimeout(timer);
  }, [ask, transcribed]);
  const transcribe = (): void => {
    if (onTranscribe === undefined || ask === 'busy') return;
    setAsk('busy');
    void onTranscribe()
      .catch(() => false)
      .then((accepted) => setAsk((current) => (current !== 'busy' ? current : accepted ? 'busy' : 'failed')));
  };
  return { ask, transcribe };
}

/**
 * **LE VOCAL D'UN COMMENTAIRE SE LIT COMME CELUI D'UN MESSAGE** (#24125,
 * miroir `CommentMediaView` iOS) — le lecteur compact partagé (#21529), puis
 * la transcription servie par le prisme de la rangée, en karaoké sur la piste
 * qu'on ENTEND, chaque passage se touchant pour y amener la lecture.
 *
 * UNE descente pour le texte et la piste (`servedCommentVoice`) : un drapeau
 * touché change les deux à la fois, jamais une transcription française au-dessus
 * d'une voix espagnole (CLAUDE.md § Prisme, cycle 128). Les bornes du karaoké
 * viennent de la piste jouée (`karaokeSegments`), qui refuse tout surlignage
 * quand le texte et la voix ne parlent pas la même langue.
 *
 * `key={track.url}` — CHANGER DE LANGUE CHANGE DE FICHIER : un `<audio>` dont
 * le `src` change en cours de lecture s'arrête sans émettre `pause`, et son
 * bouton restait « Mettre en pause » sur un silence (revue #5805, la bulle
 * d'un message pose la même clé). La clé remonte un élément neuf, à l'arrêt.
 *
 * Toucher un passage AMÈNE la lecture ET la lance : « relis-moi ça » n'attend
 * pas un second geste, y compris avant la première écoute.
 */
export function CommentVoice({
  piece,
  prism,
  fallbackLanguage,
  language,
  onExpand,
  onTranscribe,
}: {
  readonly piece: FeedMedia;
  /** Le prisme de la rangée, la langue explorée en tête. Absent ⇒ l'original. */
  readonly prism?: readonly string[] | undefined;
  readonly fallbackLanguage: string;
  readonly language: InterfaceLanguage;
  readonly onExpand: () => void;
  /** Demande la transcription du vocal ; rend vrai quand la passerelle l'a acceptée. Absent ⇒ aucune zone. */
  readonly onTranscribe?: (() => Promise<boolean>) | undefined;
}) {
  const { described, track } = useMemo(
    () => servedCommentVoice({ media: piece, prism: prism ?? NO_PRISM, fallbackLanguage }),
    [piece, prism, fallbackLanguage],
  );
  const [element, setElement] = useState<HTMLAudioElement | null>(null);
  const declaredMs = track.durationMs ?? (track.translated ? 0 : (piece.duration ?? 0));
  const playback = useElementPlayback(element, declaredMs / 1000);
  const durationMs = playback.duration > 0 ? playback.duration * 1000 : declaredMs;
  const segments = useMemo(
    () =>
      karaokeSegments({
        transcription: piece.transcription ?? undefined,
        translations: piece.translations,
        servedText: described.text,
        servedLanguage: described.language,
        trackLanguage: track.language,
        durationMs,
      }),
    [piece.transcription, piece.translations, described.text, described.language, track.language, durationMs],
  );
  const active = useKaraokeIndex(element, segments, playback.isPlaying);
  const transcriptShown = described.text.trim() !== '';
  const lang = described.language !== '' ? described.language : undefined;
  const transcribed = (transcriptionTextOf(piece.transcription) ?? '').trim() !== '';
  const { ask, transcribe } = useTranscribeAsk(transcribed, onTranscribe);

  const replayFrom = (index: number): void => {
    if (segments === undefined) return;
    const target = segmentSeekTarget(segments, index);
    if (target === null) return;
    playback.seek(target);
    if (!playback.isPlaying) playback.toggle();
  };

  return (
    <div data-comment-voice={piece.id} className="flex w-full max-w-xs flex-col gap-1">
      <CompactAudioPlayer
        key={track.url}
        src={attachmentSrc(track.url)}
        label={translate(language, 'feed.post.media.audio')}
        waveId={piece.id}
        language={language}
        durationSeconds={declaredMs / 1000}
        onExpand={onExpand}
        onElement={setElement}
        playsOver
        handOffId={piece.id}
        data={{ 'data-comment-audio': piece.id }}
        audioData={{ 'data-track-language': track.language }}
      />
      {onTranscribe !== undefined && !transcribed ? (
        <div style={BRAND_ACCENT}>
          <VoiceTranscribeZone language={language} busy={ask === 'busy'} retranscribe={false} notice={ask === 'failed' ? 'media.audio.transcribe_failed' : null} onTranscribe={transcribe} />
        </div>
      ) : null}
      {transcriptShown ? (
        <p
          data-comment-transcript=""
          className="text-check"
          style={{ color: 'var(--color-ios-ink)', ...(segments === undefined ? { opacity: TRANSCRIPT_TEXT_OPACITY } : {}) }}
          {...(lang === undefined ? {} : { lang })}
        >
          {segments === undefined
            ? described.text
            : segments.map((segment, index) => {
                const tone = karaokeTone(index, active);
                return (
                  <Fragment key={`${segment.startMs}-${index}`}>
                    <span
                      data-karaoke={tone}
                      onClick={() => replayFrom(index)}
                      className="cursor-pointer rounded-[4px] transition-[color,background-color,opacity]"
                      style={{ ...KARAOKE_STYLE[tone], transitionDuration: `${KARAOKE_TONE_MS}ms` }}
                    >
                      {segment.text}
                    </span>{' '}
                  </Fragment>
                );
              })}
        </p>
      ) : null}
    </div>
  );
}
