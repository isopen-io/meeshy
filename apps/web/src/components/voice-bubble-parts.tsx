import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { AudioHeading } from '@/lib/view/audio-kind-presentation';
import type { AudioOnDemandNotice } from '@/lib/view/use-audio-on-demand';

import { Glyph, GlyphSvg } from './glyph';
import { LENS_PREVIEW_GLYPHS } from './glyphs-lens-preview';

/**
 * LES PIÈCES DE LA BULLE AUDIO — le nom du fichier (tronqué au milieu, masqué
 * pour un vocal enregistré), le titre d'un audio qui n'est pas un vocal
 * (#21179 : fichier, talkie, messagerie), le rail neutre d'un fichier audio
 * (l'anneau dit seul l'avancement, #21529), et la zone « Transcrire », qui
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

export function VoiceRail() {
  return <span data-voice-progress aria-hidden="true" className="block h-1 w-full rounded-full" style={{ backgroundColor: 'color-mix(in srgb, currentColor 20%, transparent)' }} />;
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
