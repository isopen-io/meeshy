import '@/styles/call-button-press.css';
import type { ReactNode } from 'react';

import { MeeshyGlassButtonFace, type MeeshyGlassButtonSize } from '@/components/kit/meeshy-glass-button';
import { impact } from '@/lib/view/haptics';

/**
 * **LE BOUTON ROND DE L'APPEL ENTRANT ET DE L'ÉCRAN DE FIN** (#6382) — neutre,
 * c'est le bouton de verre du kit, isolé (#8432, #21990) ;
 * Refuser est rouge, Accepter vert. Le diamètre 68 de l'appel entrant et le
 * vert n'ont pas encore de tenue au kit (#25577) : ces boutons gardent leur
 * disque de signal, ou le verre d'appel pour « Sans vidéo ». Sa légende se lit sous lui ; son nom
 * accessible peut en dire plus (« Répondre sans vidéo » sous « Sans vidéo »).
 */

const INK = 'var(--color-on-media)';
const INK_2 = 'var(--color-on-media-3)';
const HANGUP = 'var(--ios-error-strong)';
const ANSWER = 'var(--ios-success)';

/* Refuser et Accepter gardent leur couleur de signal ; le neutre prend le verre d'appel. */
const SIGNAL_TONE = { danger: { background: HANGUP, color: INK }, accept: { background: ANSWER, color: INK } } as const;

type RoundButtonProps = {
  readonly label: string;
  readonly glyph: ReactNode;
  readonly onPress: () => void;
  readonly caption?: string;
  readonly popup?: boolean;
  readonly control?: string;
  /** Le nom par lequel un témoin, une capture ou un style le trouve. */
  readonly data?: Readonly<Record<`data-${string}`, string>>;
} & ({ readonly tone?: 'plain'; readonly size?: number } | { readonly tone: 'danger' | 'accept'; readonly size?: number });

const KIT_SIZES: ReadonlySet<number> = new Set<MeeshyGlassButtonSize>([36, 40, 44, 48, 56, 60, 64]);

const isKitSize = (size: number): size is MeeshyGlassButtonSize => KIT_SIZES.has(size);

export function RoundButton(props: RoundButtonProps) {
  const { label, glyph, onPress, caption, popup = false, control, data } = props;
  const size = props.size ?? 56;
  const kitSize = (props.tone === undefined || props.tone === 'plain') && isKitSize(size) ? size : null;
  return (
    <div className="flex flex-col items-center gap-1.5">
      <button
        type="button"
        aria-label={label}
        {...(popup ? { 'aria-haspopup': 'dialog' as const } : {})}
        {...(control === undefined ? {} : { 'data-call-control': control })}
        {...data}
        onClick={() => {
          impact('medium');
          onPress();
        }}
        className={`${kitSize === null && (props.tone === undefined || props.tone === 'plain') ? 'glass-call ' : ''}call-button-press grid place-items-center rounded-full`}
        style={kitSize !== null ? undefined : { width: size, height: size, ...(props.tone === undefined || props.tone === 'plain' ? {} : SIGNAL_TONE[props.tone]) }}
      >
        {kitSize === null ? glyph : <MeeshyGlassButtonFace glyph={glyph} size={kitSize} />}
      </button>
      {caption === undefined ? null : (
        <span className="text-mini" style={{ color: INK_2 }}>
          {caption}
        </span>
      )}
    </div>
  );
}

