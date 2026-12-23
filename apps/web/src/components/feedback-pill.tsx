import type { CSSProperties, ReactNode } from 'react';

import type { PillTone } from '@/lib/feedback/feedback-pill';
import { layerMotion } from '@/lib/view/dialog-exit';

import { Glyph } from './glyph';

/** La sortie : un léger élan vers le bas, puis la pastille remonte hors de l'écran. */
export const PILL_EXIT_MS = 260;

/* Un ressort amorti : la pastille dépasse sa place, revient, puis se pose. */
const PILL_SPRING = 'linear(0, 0.22 9%, 0.72 22%, 1.02 32%, 1.12 41%, 1.1 48%, 1 61%, 0.97 70%, 0.99 82%, 1)';

const TONES = {
  success: { fill: 'var(--color-success)', glyph: 'check' },
  notice: { fill: 'var(--color-warning)', glyph: 'warningCircle' },
  failure: { fill: 'var(--color-error)', glyph: 'x' },
} as const;

/** Le fond plein et le glyphe d'un ton, dans le mouvement de couche commun : il se tait sous « Réduire les animations ». */
export function FeedbackPillCard({
  tone,
  text,
  leaving,
  hold,
  marker,
  children,
}: {
  readonly tone: PillTone;
  readonly text: string;
  readonly leaving: boolean;
  readonly hold: (held: boolean) => void;
  readonly marker?: Readonly<Record<`data-${string}`, string>>;
  readonly children?: ReactNode;
}) {
  const { fill, glyph } = TONES[tone];
  return (
    <div
      data-feedback-pill={tone}
      {...marker}
      className="fixed inset-x-4 z-[90] mx-auto flex w-fit max-w-md items-center gap-2 rounded-card px-4 py-2 shadow-lg"
      {...layerMotion(leaving, {
        '--dialog-fade-ms': `${PILL_EXIT_MS}ms`,
        '--layer-shift': '0 calc(-100% - 2rem)',
        '--layer-scale': '0.6',
        '--layer-pop-in': PILL_SPRING,
        top: 'calc(env(safe-area-inset-top, 0px) + 0.75rem)',
        backgroundColor: fill,
        color: 'var(--color-on-state)',
      } as CSSProperties)}
      onMouseEnter={() => hold(true)}
      onMouseLeave={() => hold(false)}
      onFocus={() => hold(true)}
      onBlur={() => hold(false)}
    >
      <Glyph name={glyph} size={18} className="shrink-0" />
      <span className="min-w-0 text-body font-semibold">{text}</span>
      {children}
    </div>
  );
}

/** « > » : aller là où le retour mène. */
export function FeedbackPillOpen({ label, onOpen, marker }: { readonly label: string; readonly onOpen: () => void; readonly marker?: Readonly<Record<`data-${string}`, string>> }) {
  return (
    <button type="button" aria-label={label} data-feedback-pill-open="" {...marker} onClick={onOpen} className="btn-press -my-2 -me-3 grid size-11 shrink-0 place-items-center">
      <Glyph name="caretLeft" size={18} className="-scale-x-100 rtl:scale-x-100" />
    </button>
  );
}
