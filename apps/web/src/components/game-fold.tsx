import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { PROGRESSION_GLYPHS } from '@/components/glyphs-progression';
import { LAYER_MOTION_MS, layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import { PRESS } from './game-press';
import { GAME_INK, GAME_INK_2 } from './game-surface';

/**
 * UNE RANGÉE QUI SE DÉPLIE (épure #17584, règle 6) — le carnet des règles ne
 * déroule plus tout à la suite : chaque concept, chaque famille dessinée, la
 * section des médailles et les sept cartes sont une rangée repliée, et UNE
 * seule est ouverte à la fois (`useOneOpen`).
 *
 * Replié ne veut pas dire absent : le panneau reste dans le document (`hidden`),
 * donc atteignable par le bouton — et le bouton est le seul contrôle, nommé par
 * la rangée, avec `aria-expanded` et `aria-controls`.
 */
export type OneOpen = {
  readonly isOpen: (id: string) => boolean;
  readonly toggle: (id: string) => void;
  readonly open: (id: string) => void;
};

export function useOneOpen(initial: string | null = null): OneOpen {
  const [openId, setOpenId] = useState<string | null>(initial);
  return {
    isOpen: (id) => openId === id,
    toggle: (id) => setOpenId((current) => (current === id ? null : id)),
    open: (id) => setOpenId(id),
  };
}

export function GameFold({
  id,
  open,
  onToggle,
  level = 3,
  headingId,
  lead,
  title,
  className,
  children,
}: {
  readonly id: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly level?: 2 | 3;
  readonly headingId?: string;
  /** Ce qui précède le nom dans la rangée (l'oiseau qui parle, un dessin décoratif). */
  readonly lead?: ReactNode;
  readonly title: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const Heading = level === 2 ? 'h2' : 'h3';
  const panel = `${id}-panel`;
  const button = useRef<HTMLButtonElement | null>(null);
  const touched = useRef(false);
  /* Refermée par SON bouton, la rangée fond avant de se cacher (#18328). Fermée parce qu'une autre s'ouvre, elle cède sa
     place tout de suite : tenue 200 ms, elle déplacerait la rangée ouverte juste après que l'écran s'est calé dessus. */
  const closedByHand = useRef(false);
  const shown = useLayerPresence(open ? true : null, closedByHand.current ? LAYER_MOTION_MS : 0);
  useLayoutEffect(() => {
    if (open) closedByHand.current = false;
  }, [open]);
  useLayoutEffect(() => {
    if (!touched.current || !open) return;
    touched.current = false;
    button.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [open]);
  return (
    <div data-game-fold={id} className={className}>
      <Heading {...(headingId === undefined ? {} : { id: headingId })} className="text-body font-bold" style={{ color: GAME_INK }}>
        <button
          ref={button}
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => {
            touched.current = true;
            closedByHand.current = open;
            onToggle();
          }}
          className={`${PRESS} flex w-full items-center gap-2 text-start`}
          style={{ minHeight: 44 }}
        >
          {lead}
          <span className="min-w-0 flex-1">{title}</span>
          <span
            aria-hidden="true"
            data-game-fold-chevron=""
            data-open={open ? 'true' : 'false'}
            className={`grid shrink-0 place-items-center ${open ? 'rotate-90' : 'rtl:-scale-x-100'}`}
            style={{ color: GAME_INK_2, transition: 'transform var(--motion-morph-duration) var(--motion-morph)' }}
          >
            <GlyphSvg glyph={PROGRESSION_GLYPHS.caretRight} size={16} />
          </span>
        </button>
      </Heading>
      <div id={panel} hidden={shown.value === null} {...(open ? { 'data-game-rise': '' } : shown.leaving ? layerMotion(true) : {})} className="flex flex-col gap-3 pb-2">
        {children}
      </div>
    </div>
  );
}
