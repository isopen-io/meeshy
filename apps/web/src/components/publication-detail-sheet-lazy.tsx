import { lazy, Suspense } from 'react';

import type { PublicationDetailOpening } from '@/lib/view/use-publication-detail-sheet';

/**
 * LE CHUNK À LA DEMANDE (#21167) — même motif que
 * `publication-viewers-sheet-lazy.tsx` : une conversation dont on ne touche
 * aucune carte ne télécharge ni la carte du fil, ni le fil de commentaires,
 * ni leurs catalogues.
 *
 * La fermeture nomme SON ouverture (`usePublicationDetailSheet`) : le `close`
 * tardif d'une feuille démontée ne referme pas celle qui l'a remplacée.
 */
const LazyPublicationDetailSheet = lazy(() => import('./publication-detail-sheet').then((m) => ({ default: m.PublicationDetailSheet })));

export function PublicationDetailSheetLazy({
  opening,
  onClose,
}: {
  readonly opening: PublicationDetailOpening;
  readonly onClose: (opening: PublicationDetailOpening) => void;
}) {
  return (
    <Suspense fallback={null}>
      <LazyPublicationDetailSheet postId={opening.postId} search={opening.search} returnFocus={opening.returnFocus} onClose={() => onClose(opening)} />
    </Suspense>
  );
}
