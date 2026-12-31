import { spokenLanguageName } from '@/lib/view/language-name';
import type { ServedTrack } from '@/lib/api/prism';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { AudioHeading } from '@/lib/view/audio-kind-presentation';
import type { AudioOnDemandNotice } from '@/lib/view/use-audio-on-demand';

import { GlyphSvg } from './glyph';
import { LENS_PREVIEW_GLYPHS } from './glyphs-lens-preview';

/**
 * LES PIÈCES DE LA BULLE AUDIO — le nom du fichier (tronqué au milieu, masqué
 * pour un vocal enregistré), le titre d'un audio qui n'est pas un vocal
 * (#21179 : fichier, talkie, messagerie ; son glyphe dit la nature comme iOS,
 * #21693), et la zone « Transcrire », qui
 * demande la transcription à la demande (`useAudioOnDemand`) avec son état en
 * cours et son échec. Elle se pose en bas à droite du lecteur, en gras, sans
 * icône, et dit « Retranscrire » quand la transcription est affichée (#21749,
 * miroir iOS `retranscribeButton`). Extraites de `attachment-blocks.tsx` pour le garder
 * sous budget.
 */
export function VoiceFileName({ label, originalName }: { readonly label: string | null; readonly originalName: string }) {
  if (label === null) return null;
  return (
    <span data-voice-filename title={originalName.trim()} className="block min-w-0 truncate text-mini opacity-70">
      {label}
    </span>
  );
}

const HEADING_TITLE = {
  file: 'media.audio.kind.file',
  talkie: 'media.audio.kind.talkie',
  voicemail: 'media.audio.kind.voicemail',
} as const satisfies Record<AudioHeading, string>;

const HEADING_GLYPH = {
  file: LENS_PREVIEW_GLYPHS.musicNote,
  talkie: LENS_PREVIEW_GLYPHS.broadcast,
  voicemail: LENS_PREVIEW_GLYPHS.voicemail,
} as const satisfies Record<AudioHeading, unknown>;

const TAIL_LENGTH = 8;

function MiddleCutName({ name, originalName }: { readonly name: string; readonly originalName: string }) {
  const head = name.slice(0, Math.max(name.length - TAIL_LENGTH, 0));
  return (
    <span data-voice-filename dir="auto" title={originalName.trim()} className="flex min-w-0">
      {head === '' ? null : <span className="min-w-0 truncate">{head}</span>}
      <span data-voice-filename-tail="" className="shrink-0">
        {name.slice(head.length)}
      </span>
    </span>
  );
}

function HeadingGlyph({ heading }: { readonly heading: AudioHeading }) {
  return <GlyphSvg glyph={HEADING_GLYPH[heading]} size={13} />;
}

export function VoiceKindHeading({
  heading,
  fileName,
  originalName,
  language,
  onOpen,
}: {
  readonly heading: AudioHeading;
  readonly fileName: string | null;
  readonly originalName: string;
  readonly language: InterfaceLanguage;
  /** Le titre est la porte vers le plein écran tant que le pourcentage se tait (`fullscreenDoor`, #25404). */
  readonly onOpen?: (() => void) | undefined;
}) {
  const said = (
    <>
      <span aria-hidden="true" className="grid shrink-0 place-items-center" style={{ color: 'var(--accent)' }}>
        <HeadingGlyph heading={heading} />
      </span>
      <span className="shrink-0 font-semibold opacity-70">{translate(language, HEADING_TITLE[heading])}</span>
      {fileName === null ? null : <MiddleCutName name={fileName} originalName={originalName} />}
    </>
  );
  if (onOpen === undefined) {
    return (
      <div data-voice-kind={heading} className="flex min-w-0 items-center gap-1 text-mini">
        {said}
      </div>
    );
  }
  const name = originalName.trim();
  const open = translate(language, 'media.viewer.open_fullscreen');
  return (
    <button
      type="button"
      data-voice-kind={heading}
      aria-label={name === '' ? open : `${open} — ${name}`}
      onClick={onOpen}
      className="btn-press tap-target-22 relative flex min-w-0 items-center gap-1 self-start text-start text-mini focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {said}
    </button>
  );
}

export function VoiceTranscribeZone({
  language,
  busy,
  retranscribe,
  notice,
  onTranscribe,
}: {
  readonly language: InterfaceLanguage;
  readonly busy: boolean;
  readonly retranscribe: boolean;
  readonly notice: AudioOnDemandNotice | null;
  readonly onTranscribe: () => void;
}) {
  return (
    <div data-voice-transcribe-zone className="flex items-center justify-end gap-2">
      <span role="status" data-voice-transcribe-notice className="min-w-0 text-mini opacity-80">
        {notice !== null && !busy ? translate(language, notice) : null}
      </span>
      <button
        type="button"
        data-voice-transcribe
        aria-busy={busy}
        disabled={busy}
        onClick={onTranscribe}
        className="btn-press tap-target-22 shrink-0 rounded-chip px-2 text-mini font-bold"
        style={{ backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)', color: 'var(--accent)', opacity: busy ? 0.6 : 1 }}
      >
        {translate(language, busy ? 'media.audio.transcribing' : retranscribe ? 'media.audio.retranscribe' : 'media.audio.transcribe')}
      </button>
    </div>
  );
}

/** La voix qu'on entend, quand ce n'est pas celle de l'auteur : clonée ou de synthèse, et sa langue. `null` : l'original. */
export function voiceOriginOf(language: InterfaceLanguage, track: Pick<ServedTrack, 'translated' | 'cloned' | 'language'>, author: string | undefined): string | null {
  if (!track.translated) return null;
  const spoken = { language: spokenLanguageName(track.language) };
  if (track.cloned !== true) return translate(language, 'translation.voice.synthetic', spoken);
  const name = (author ?? '').trim().split(/\s+/u)[0] ?? '';
  return name === '' ? translate(language, 'translation.voice.cloned', spoken) : translate(language, 'translation.voice.clonedOf', { ...spoken, name });
}

/**
 * LA VOIX SE NOMME LÀ OÙ ON L'ÉCOUTE (#26429, loi 7) — « Voix clonée de Lucía, en français » ou « Voix de synthèse, en
 * français », tant que la piste traduite joue. L'original ne dit rien.
 */
export function VoiceOriginLine({ track, author, isPlaying, language, className }: { readonly track: ServedTrack; readonly author: string | undefined; readonly isPlaying: boolean; readonly language: InterfaceLanguage; readonly className?: string }) {
  const origin = isPlaying ? voiceOriginOf(language, track, author) : null;
  return origin === null ? null : (
    <p data-voice-origin={track.cloned === true ? 'cloned' : 'synthetic'} className={`text-mini${className === undefined ? '' : ` ${className}`}`}>
      {origin}
    </p>
  );
}
