import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand/react';

import { sessionStore } from '@/lib/api/session';
import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';
import { clearFeedbackPill, dismissFeedbackPill, feedbackPillLifetime, feedbackPillStore, type FeedbackPill, type FeedbackPillKind } from '@/lib/view/feedback-pill';
import { impact, success, warning } from '@/lib/view/haptics';
import { useTopModalHost } from '@/lib/view/top-modal-host';

import { GlyphSvg } from './glyph';
import { GLYPHS } from './glyphs';

const GROUND: Readonly<Record<FeedbackPillKind, string>> = {
  success: 'var(--color-ok)',
  warning: 'var(--color-warn)',
  error: 'var(--color-error)',
};

const GLYPH = { success: GLYPHS.check, warning: GLYPHS.warningCircle, error: GLYPHS.x } as const;

const CUE: Readonly<Record<FeedbackPillKind, () => unknown>> = { success: () => success(), warning: () => warning(), error: () => impact('rigid') };

/** Remontée d'autant, la pilule rentre d'où elle vient. */
const SWIPE_AWAY = 24;

/**
 * L'HÔTE DE LA PILULE DES RETOURS (#26117) — un seul par application, dans la couche du dessus : elle se
 * lit et se touche aussi par-dessus une feuille ouverte. Ses deux régions d'annonce existent AVANT la
 * première phrase : nées avec elle, elles ne s'annonceraient pas.
 */
export function FeedbackPillHost() {
  const carrier = useTopModalHost();
  const current = useStore(feedbackPillStore, (state) => state.current);
  const viewer = useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user.id : null));
  const shown = useLayerPresence(current);
  const said = useRef<string | null>(null);

  const account = useRef(viewer);
  useEffect(() => {
    if (account.current === viewer) return;
    account.current = viewer;
    clearFeedbackPill();
  }, [viewer]);

  useEffect(() => {
    if (current === null || said.current === current.id) return;
    said.current = current.id;
    CUE[current.kind]();
  }, [current]);

  const spoken = current === null ? '' : current.action === undefined ? current.message : `${current.message}, ${current.action.label}`;
  return createPortal(
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {current?.kind === 'error' ? '' : spoken}
      </div>
      <div role="alert" className="sr-only">
        {current?.kind === 'error' ? spoken : ''}
      </div>
      {shown.value === null ? null : <Pill key={shown.value.id} pill={shown.value} leaving={shown.leaving} />}
    </>,
    carrier,
  );
}

function Pill({ pill, leaving }: { readonly pill: FeedbackPill; readonly leaving: boolean }) {
  /* TENUE, ELLE RESTE (#21151) : survolée ou sous le focus, elle attend ; lâchée, son temps repart de zéro. */
  const [held, setHeld] = useState(false);
  const from = useRef<number | null>(null);
  const dismiss = () => dismissFeedbackPill(pill.id);
  useEffect(() => {
    if (held || leaving) return undefined;
    const timer = setTimeout(() => dismissFeedbackPill(pill.id), feedbackPillLifetime(pill));
    return () => clearTimeout(timer);
  }, [held, leaving, pill]);

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = from.current;
    from.current = null;
    if (start !== null && start - event.clientY >= SWIPE_AWAY) dismiss();
  };
  const face = (
    <>
      <GlyphSvg glyph={GLYPH[pill.kind]} size={18} />
      <span className="min-w-0 text-start" style={{ overflowWrap: 'anywhere' }}>
        {pill.message}
      </span>
      {pill.action === undefined ? null : (
        <span className="flex shrink-0 items-center gap-1 font-bold">
          {pill.action.label}
          <GlyphSvg glyph={GLYPHS.caretLeft} size={12} className="-scale-x-100 rtl:scale-x-100" />
        </span>
      )}
    </>
  );
  const body = 'flex max-w-full items-center gap-2 rounded-chip px-4 py-2 text-secondary font-semibold';
  return (
    <div
      className="pointer-events-none fixed inset-x-4 z-[91] flex justify-center"
      style={{ insetBlockStart: 'calc(var(--safe-top, 0px) + 8px)' }}
    >
      <div
        data-feedback-pill={pill.kind}
        className="pointer-events-auto max-w-md rounded-chip shadow-cast"
        {...layerMotion(leaving, {
          '--layer-shift': '0 calc(-100% - 16px)',
          '--layer-scale': 0.4,
          transformOrigin: 'top center',
          touchAction: 'pan-x',
          backgroundColor: GROUND[pill.kind],
          color: 'var(--color-on-state)',
        } as CSSProperties)}
        onMouseEnter={() => setHeld(true)}
        onMouseLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
        onPointerDown={(event) => (from.current = event.clientY)}
        onPointerUp={onPointerUp}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.stopPropagation();
          dismiss();
        }}
      >
        {pill.action === undefined ? (
          <div className={body} aria-hidden="true" style={{ minHeight: 44 }}>
            {face}
          </div>
        ) : (
          <button
            type="button"
            data-feedback-pill-action=""
            className={body}
            style={{ minHeight: 44 }}
            onClick={() => {
              dismiss();
              pill.action?.run();
            }}
          >
            {face}
          </button>
        )}
      </div>
    </div>
  );
}
