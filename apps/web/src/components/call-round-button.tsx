import '@/styles/call-button-press.css';
import type { ReactNode } from 'react';

import { MeeshyGlassButtonFace, type MeeshyGlassButtonSize } from '@/components/kit/meeshy-glass-button';
import { impact } from '@/lib/view/haptics';

/**
 * **LE BOUTON ROND DE L'APPEL ENTRANT ET DE L'ÉCRAN DE FIN** (#6382) — neutre,
 * c'est le bouton de verre du kit, isolé (#8432, #21990) ;
 * Refuser est rouge, Accepter vert : leur diamètre (68) et le vert n'ont pas
 * encore de tenue au kit, ils gardent leur disque de signal. Sa légende se lit sous lui ; son nom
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
} & ({ readonly tone?: 'plain'; readonly size?: MeeshyGlassButtonSize } | { readonly tone: 'danger' | 'accept'; readonly size?: number });

export function RoundButton(props: RoundButtonProps) {
  const { label, glyph, onPress, caption, popup = false, control, data } = props;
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
        className="call-button-press grid place-items-center rounded-full"
        style={props.tone === undefined || props.tone === 'plain' ? undefined : { width: props.size ?? 56, height: props.size ?? 56, ...SIGNAL_TONE[props.tone] }}
      >
        {props.tone === undefined || props.tone === 'plain' ? <MeeshyGlassButtonFace glyph={glyph} size={props.size ?? 56} /> : glyph}
      </button>
      {caption === undefined ? null : (
        <span className="text-mini" style={{ color: INK_2 }}>
          {caption}
        </span>
      )}
    </div>
  );
}

