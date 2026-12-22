import '@/styles/call-button-press.css';
import type { ReactNode } from 'react';

import { MeeshyGlassButtonFace, type MeeshyGlassButtonKind, type MeeshyGlassButtonSize } from '@/components/kit/meeshy-glass-button';
import { impact } from '@/lib/view/haptics';

/**
 * **LE BOUTON ROND DE L'APPEL ENTRANT ET DE L'ÉCRAN DE FIN** (#6382) — c'est le
 * bouton de verre du kit, isolé (#8432, #21990, #25577) : le neutre est son verre,
 * Refuser son rouge plein, Accepter et Réessayer son vert plein de confirmation.
 * Sa légende se lit sous lui ; son nom accessible peut en dire plus (« Répondre
 * sans vidéo » sous « Sans vidéo »).
 */

const INK_2 = 'var(--color-on-media-3)';

type RoundTone = 'plain' | 'danger' | 'accept';

const KIND: Readonly<Record<RoundTone, MeeshyGlassButtonKind>> = { plain: 'normal', danger: 'destructive', accept: 'confirm' };

type RoundButtonProps = {
  readonly label: string;
  readonly glyph: ReactNode;
  readonly onPress: () => void;
  readonly caption?: string;
  readonly popup?: boolean;
  readonly control?: string;
  readonly tone?: RoundTone;
  readonly size?: MeeshyGlassButtonSize;
  /** Le nom par lequel un témoin, une capture ou un style le trouve. */
  readonly data?: Readonly<Record<`data-${string}`, string>>;
};

export function RoundButton({ label, glyph, onPress, caption, popup = false, control, tone = 'plain', size = 56, data }: RoundButtonProps) {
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
      >
        <MeeshyGlassButtonFace glyph={glyph} kind={KIND[tone]} size={size} />
      </button>
      {caption === undefined ? null : (
        <span className="text-mini" style={{ color: INK_2 }}>
          {caption}
        </span>
      )}
    </div>
  );
}
