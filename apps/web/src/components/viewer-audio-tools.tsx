import '@/styles/viewer-audio-tools.css';
import '@/styles/kit-motion.css';
import type { ButtonHTMLAttributes, KeyboardEvent as ReactKeyboardEvent, ReactNode, SyntheticEvent } from 'react';

import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { flag } from '@/lib/languages';
import { spokenLanguageName } from '@/lib/view/language-name';
import type { AudioOnDemandNotice } from '@/lib/view/use-audio-on-demand';

import { Glyph } from './glyph';
import { MeeshyGlass } from './kit/meeshy-glass-tone';

/**
 * LES DEUX DEMANDES DE LA PAGE AUDIO (#9256) — « Transcrire » sous
 * « Aucune transcription », et « Traduire », qui déplie les langues qu'on
 * peut demander : miroir de `transcriptionEmptyState` et de la feuille de
 * traduction d'`AudioFullscreenView` iOS. Extraites de `viewer-audio-page.tsx`
 * pour le garder sous budget ; l'état vit dans `useAudioOnDemand`.
 *
 * Comme les autres commandes de la page, elles COUPENT leurs événements : un
 * toucher n'y bascule pas le plateau, Espace y active le bouton sous le focus.
 */
const contain = (event: SyntheticEvent): void => event.stopPropagation();

const containKeys = (event: ReactKeyboardEvent): void => {
  if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
};

type ChipProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children' | 'type' | 'style'> & {
  readonly selected?: boolean;
  readonly strong?: boolean;
  readonly children: ReactNode;
  readonly [data: `data-${string}`]: string | boolean | undefined;
};

/** LA PUCE DE VERRE DU LECTEUR (#21529) — le verre du kit, libellé : 44 px, l'appui du verre, l'accent quand elle est choisie. */
export function ViewerAudioChip({ selected = false, strong = false, disabled = false, children, ...button }: ChipProps) {
  return (
    <MeeshyGlass
      as="button"
      type="button"
      tone="deep"
      interactive
      disabled={disabled}
      {...(selected || strong ? { tint: 'accent' as const } : {})}
      className={`flex min-h-11 items-center rounded-full text-on-media ${strong ? 'mx-auto gap-2 px-4 text-check font-bold' : 'gap-1 px-3 text-mini font-semibold'}`}
      {...button}
    >
      {children}
    </MeeshyGlass>
  );
}

export function TranscribeAction({ language, busy, onTranscribe }: { readonly language: InterfaceLanguage; readonly busy: boolean; readonly onTranscribe: () => void }) {
  return (
    <ViewerAudioChip
      strong
      data-viewer-audio-transcribe
      aria-busy={busy}
      disabled={busy}
      onClick={(event) => {
        contain(event);
        onTranscribe();
      }}
      onPointerDown={contain}
      onKeyDown={containKeys}
    >
      <Glyph name="microphone" size={16} />
      <span>{translate(language, busy ? 'media.audio.transcribing' : 'media.audio.transcribe')}</span>
    </ViewerAudioChip>
  );
}

export function TranslateOffers({
  language,
  offers,
  pending,
  expanded,
  onToggle,
  onRequest,
}: {
  readonly language: InterfaceLanguage;
  readonly offers: readonly string[];
  readonly pending: readonly string[];
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onRequest: (code: string) => void;
}) {
  if (offers.length === 0) return null;
  return (
    <div className="flex flex-col items-center gap-2" onClick={contain} onPointerDown={contain} onKeyDown={containKeys}>
      <ViewerAudioChip data-viewer-audio-translate aria-expanded={expanded} onClick={onToggle}>
        <Glyph name="translate" size={16} />
        <span>{translate(language, 'media.audio.translate')}</span>
      </ViewerAudioChip>
      {expanded ? (
        <div role="group" data-viewer-audio-offers="" aria-label={translate(language, 'media.audio.translate')} className="viewer-audio-offers flex flex-wrap justify-center gap-2">
          {offers.map((code) => {
            const isPending = pending.includes(code);
            const name = spokenLanguageName(code);
            return (
              <ViewerAudioChip key={code} lang={code} data-viewer-audio-translate-to={code} aria-busy={isPending} aria-label={translate(language, 'media.audio.translate_to', { language: name })} onClick={() => onRequest(code)}>
                <span aria-hidden>{flag(code)}</span>
                <span>{isPending ? translate(language, 'media.audio.translating') : name}</span>
              </ViewerAudioChip>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function OnDemandNotice({ language, notice }: { readonly language: InterfaceLanguage; readonly notice: AudioOnDemandNotice | null }) {
  return (
    <p role="status" className="text-center text-mini opacity-80" {...(notice !== null ? { 'data-viewer-audio-notice': true } : {})}>
      {notice !== null ? translate(language, notice) : null}
    </p>
  );
}
