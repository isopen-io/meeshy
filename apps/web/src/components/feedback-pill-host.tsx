import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand/react';

import type { FeedbackPill } from '@/lib/feedback/feedback-pill';
import { useLayerPresence } from '@/lib/view/dialog-exit';
import { useTopModalHost } from '@/lib/view/top-modal-host';

import { FeedbackPillCard, FeedbackPillOpen, PILL_EXIT_MS } from './feedback-pill';

export const FEEDBACK_PILL_MS = 4000;

const shownPill = createStore<{ readonly pill: FeedbackPill | null }>(() => ({ pill: null }));

/** La région d'annonce naît vide, avant son premier texte : née avec lui, un lecteur d'écran ne l'entendrait pas. */
export function FeedbackPillHost() {
  const pill = useStore(shownPill, (state) => state.pill);
  const carrier = useTopModalHost();
  const [held, setHeld] = useState(false);
  const shown = useLayerPresence(pill, PILL_EXIT_MS);

  useEffect(() => {
    if (pill === null) setHeld(false);
  }, [pill]);

  useEffect(() => {
    if (pill === null || held) return undefined;
    const timer = setTimeout(() => dismiss(pill), FEEDBACK_PILL_MS);
    return () => clearTimeout(timer);
  }, [pill, held]);

  const { value } = shown;
  return createPortal(
    <div role="status" aria-live="polite">
      {value === null ? null : (
        <FeedbackPillCard tone={value.tone} text={value.text} leaving={shown.leaving} hold={setHeld}>
          {value.open === undefined ? null : (
            <FeedbackPillOpen
              label={value.open.label}
              onOpen={() => {
                dismiss(value);
                value.open?.run();
              }}
            />
          )}
        </FeedbackPillCard>
      )}
    </div>,
    carrier,
  );
}

function dismiss(pill: FeedbackPill): void {
  shownPill.setState((state) => (state.pill === pill ? { pill: null } : state));
}

let mounted = false;

/** La pastille se monte seule, au premier retour : elle sert aussi les écrans hors de la coquille, comme la connexion. */
export function presentFeedbackPill(pill: FeedbackPill): void {
  if (!mounted) {
    mounted = true;
    createRoot(document.createElement('div')).render(<FeedbackPillHost />);
  }
  setTimeout(() => shownPill.setState({ pill }), 0);
}
