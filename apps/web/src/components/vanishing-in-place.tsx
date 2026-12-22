import { useEffect, useState, type ReactNode } from 'react';

import { ARRIVAL_MOTION_MS } from '@/lib/view/arrival-motion';
import { FLAG_HANDOFF_OUT_END } from '@/lib/view/flag-handoff';

/**
 * CE QUI QUITTE UNE RANGÉE S'EFFACE LÀ OÙ IL ÉTAIT (#25180, #25462) — peint le
 * temps de son fondu, sans tenir aucune place (hauteur nulle, la rangée suivante
 * vient s'y poser), ni se lire, ni se toucher ; puis il quitte le fil.
 */
export function VanishingInPlace({ children, marker }: { readonly children: ReactNode; readonly marker: 'data-flags-vanishing' | 'data-capsule-vanishing' }) {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setGone(true), ARRIVAL_MOTION_MS * FLAG_HANDOFF_OUT_END);
    return () => clearTimeout(timer);
  }, []);
  if (gone) return null;
  return (
    <div {...{ [marker]: '' }} className="thread-flags-vanishing" style={{ height: 0 }} aria-hidden inert>
      {children}
    </div>
  );
}
