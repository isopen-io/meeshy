import { useEffect, useState, type ReactNode } from 'react';

import { ARRIVAL_MOTION_MS } from '@/lib/view/arrival-motion';
import { FLAG_HANDOFF_OUT_END } from '@/lib/view/flag-handoff';

/**
 * CE QUI QUITTE UNE RANGÉE S'EFFACE LÀ OÙ IL ÉTAIT (#25180, #25462) — peint le
 * temps de son fondu, sans tenir aucune place (hauteur nulle, la rangée suivante
 * vient s'y poser), ni se lire, ni se toucher ; puis il quitte le fil.
 *
 * `inFlow` (#26609) — pour ce qui s'efface dans une LIGNE qui reste montée (les
 * drapeaux d'un ancien porteur qui a des réactions) : le fantôme y tient sa
 * place le temps de son fondu, sans quoi les capsules qui le suivent glisseraient
 * vers lui dès le premier instant, avant même que les drapeaux soient effacés.
 * Il ne la libère qu'en partant, à la fin du fondu, quand il n'y a plus rien à
 * lire à cet endroit.
 */
export function VanishingInPlace({
  children,
  marker,
  inFlow = false,
}: {
  readonly children: ReactNode;
  readonly marker: 'data-flags-vanishing' | 'data-capsule-vanishing';
  readonly inFlow?: boolean;
}) {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setGone(true), ARRIVAL_MOTION_MS * FLAG_HANDOFF_OUT_END);
    return () => clearTimeout(timer);
  }, []);
  if (gone) return null;
  return (
    <div {...{ [marker]: '' }} className="thread-flags-vanishing" {...(inFlow ? {} : { style: { height: 0 } })} aria-hidden inert>
      {children}
    </div>
  );
}
