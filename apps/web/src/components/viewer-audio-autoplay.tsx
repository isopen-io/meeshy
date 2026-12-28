import type { KeyboardEvent as ReactKeyboardEvent, SyntheticEvent } from 'react';

import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useAudioAutoplay } from '@/lib/view/use-audio-autoplay';

import { IosSwitch } from './ios-switch';

const contain = (event: SyntheticEvent): void => event.stopPropagation();

const containKeys = (event: ReactKeyboardEvent): void => {
  if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
};

/**
 * « LECTURE AUTOMATIQUE » (#26782) — l'interrupteur du plein écran audio, à côté
 * du compteur de pages. Comme les autres commandes de la page, il COUPE ses
 * événements : le toucher ne bascule pas le plateau, Espace ne met pas le vocal
 * en pause.
 */
export function ViewerAudioAutoplay({ language }: { readonly language: InterfaceLanguage }) {
  const [on, set] = useAudioAutoplay();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      data-viewer-audio-autoplay=""
      className="btn-press flex min-h-11 items-center gap-2 rounded-full px-1 text-mini font-semibold text-on-media"
      onClick={(event) => {
        contain(event);
        set(!on);
      }}
      onPointerDown={contain}
      onKeyDown={containKeys}
    >
      <span>{translate(language, 'media.audio.autoplay')}</span>
      <IosSwitch checked={on} tint="var(--accent, var(--color-ios-brand))" />
    </button>
  );
}
