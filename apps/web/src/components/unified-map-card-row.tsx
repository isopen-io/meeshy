import { useEffect, useRef, type ReactNode } from 'react';

import { cardRowMetrics, mountedAround, settledIndex } from '@/lib/map/unified-map-people';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

/**
 * **LA RANGÉE DE FICHES QUI DÉFILE PAR-DESSUS LA CARTE** (#22652, iso `UnifiedMapPersonCardRow` d'iOS, vues A2 et A3) :
 * des fiches de même largeur et de même hauteur, à crans (`scroll-snap`), les voisines dépassant des bords. La fiche
 * qui s'arrête au centre choisit la personne (après 150 ms de calme : rien n'est publié pendant le défilement), et une
 * personne choisie ailleurs (rail, épingle, ↑/↓) y amène sa fiche — sans glissement sous « Réduire les animations ».
 * Seules la fiche centrée et ses voisines sont montées ; les autres gardent leur place.
 */

const SETTLE_CALM_MS = 150;
const MIN_CARD_HEIGHT = 196;

export function UnifiedMapCardRow({
  rail,
  selectedId,
  width,
  renderCard,
  onSettle,
}: {
  /** Les personnes, dans l'ordre du rail : une fiche chacune. */
  readonly rail: readonly string[];
  readonly selectedId: string | null;
  /** La largeur de la scène : la géométrie de la rangée s'y mesure. */
  readonly width: number;
  /** La fiche d'une personne MONTÉE (la centrée et ses voisines). */
  readonly renderCard: (personId: string) => ReactNode;
  readonly onSettle: (personId: string) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const calm = useRef<ReturnType<typeof setTimeout> | null>(null);
  const metrics = cardRowMetrics(width);
  const stride = metrics.cardWidth + metrics.spacing;
  const mounted = mountedAround({ selected: selectedId, rail });
  const selectedIndex = selectedId === null ? -1 : rail.indexOf(selectedId);

  useEffect(() => {
    const node = row.current;
    if (node === null || selectedIndex < 0 || typeof node.scrollTo !== 'function') return;
    const target = selectedIndex * stride * (getComputedStyle(node).direction === 'rtl' ? -1 : 1);
    if (Math.abs(node.scrollLeft - target) < 1) return;
    node.scrollTo({ left: target, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [selectedIndex, stride]);

  useEffect(
    () => () => {
      if (calm.current !== null) clearTimeout(calm.current);
    },
    [],
  );

  const onScroll = (): void => {
    if (calm.current !== null) clearTimeout(calm.current);
    calm.current = setTimeout(() => {
      const node = row.current;
      if (node === null) return;
      const index = settledIndex({ scrolled: Math.abs(node.scrollLeft), metrics, count: rail.length });
      const id = index === null ? undefined : rail[index];
      if (id !== undefined && id !== selectedId) onSettle(id);
    }, SETTLE_CALM_MS);
  };

  return (
    <div data-unified-map-cards="" className="pointer-events-auto -mx-3 mb-3">
      <div
        ref={row}
        onScroll={onScroll}
        className="flex overflow-x-auto"
        style={{ gap: metrics.spacing, paddingInline: metrics.inset, scrollSnapType: 'x mandatory', scrollbarWidth: 'none', overscrollBehaviorX: 'contain' }}
      >
        {rail.map((personId) => (
          <div key={personId} data-unified-map-card-slot={personId} className="grid" style={{ flex: `0 0 ${metrics.cardWidth}px`, minHeight: MIN_CARD_HEIGHT, scrollSnapAlign: 'center' }}>
            {mounted.has(personId) ? (
              renderCard(personId)
            ) : (
              <div aria-hidden="true" className="rounded-card" style={{ backgroundColor: 'var(--color-ios-surface)', border: '1px solid var(--color-border)' }} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
