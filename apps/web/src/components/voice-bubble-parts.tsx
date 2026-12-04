import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { AudioHeading } from '@/lib/view/audio-kind-presentation';
import type { AudioOnDemandNotice } from '@/lib/view/use-audio-on-demand';

import { Glyph, GlyphSvg } from './glyph';
import { LENS_PREVIEW_GLYPHS } from './glyphs-lens-preview';

/**
 * LES PIÈCES DE LA BULLE AUDIO — le nom du fichier (tronqué au milieu, masqué
 * pour un vocal enregistré), le titre d'un audio qui n'est pas un vocal
 * (#21179 : fichier, talkie, messagerie), la barre de lecture d'un fichier
 * audio, et la zone « Transcrire », qui
 * demande la transcription à la demande (`useAudioOnDemand`) avec son état en
 * cours et son échec. Extraites de `attachment-blocks.tsx` pour le garder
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

function HeadingGlyph({ heading }: { readonly heading: AudioHeading }) {
  if (heading === 'file') return <GlyphSvg glyph={LENS_PREVIEW_GLYPHS.musicNote} size={13} />;
  return <Glyph name={heading === 'talkie' ? 'microphone' : 'phone'} size={13} />;
}

export function VoiceKindHeading({
  heading,
  fileName,
  originalName,
  language,
}: {
  readonly heading: AudioHeading;
  readonly fileName: string | null;
  readonly originalName: string;
  readonly language: InterfaceLanguage;
}) {
  return (
    <div data-voice-kind={heading} className="flex min-w-0 items-center gap-1 text-mini">
      <span aria-hidden="true" className="grid shrink-0 place-items-center" style={{ color: 'var(--accent)' }}>
        <HeadingGlyph heading={heading} />
      </span>
      <span className="shrink-0 font-semibold opacity-70">{translate(language, HEADING_TITLE[heading])}</span>
      {fileName === null ? null : (
        <span data-voice-filename title={originalName.trim()} className="min-w-0 truncate">
          {fileName}
        </span>
      )}
    </div>
  );
}

export function VoiceProgressBar({ fraction }: { readonly fraction: number }) {
  return (
    <span data-voice-progress className="relative block h-1 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'color-mix(in srgb, currentColor 20%, transparent)' }}>
      <span data-voice-progress-fill className="voice-progress-fill absolute inset-0 block rounded-full" style={{ transform: `scaleX(${Math.min(1, Math.max(0, fraction))})`, backgroundColor: 'currentColor' }} />
    </span>
  );
}

export function VoiceTranscribeZone({
  language,
  busy,
  notice,
  onTranscribe,
}: {
  readonly language: InterfaceLanguage;
  readonly busy: boolean;
  readonly notice: AudioOnDemandNotice | null;
  readonly onTranscribe: () => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        data-voice-transcribe
        aria-busy={busy}
        disabled={busy}
        onClick={onTranscribe}
        className="btn-press tap-target-22 flex items-center gap-1 rounded-chip px-2 text-mini font-semibold"
        style={{ backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)', color: 'var(--accent)', opacity: busy ? 0.6 : 1 }}
      >
        <Glyph name="microphone" size={14} />
        <span>{translate(language, busy ? 'media.audio.transcribing' : 'media.audio.transcribe')}</span>
      </button>
      <span role="status" data-voice-transcribe-notice className="text-mini opacity-80">
        {notice !== null && !busy ? translate(language, notice) : null}
      </span>
    </div>
  );
}
