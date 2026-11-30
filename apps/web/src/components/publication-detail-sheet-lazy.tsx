import { lazy, Suspense } from 'react';

import type { PublicationDetailSheetProps } from './publication-detail-sheet';

/**
 * LE CHUNK À LA DEMANDE (#21167) — même motif que
 * `publication-viewers-sheet-lazy.tsx` : une conversation dont on ne touche
 * aucune carte ne télécharge ni la carte du fil, ni le fil de commentaires,
 * ni leurs catalogues.
 */
const LazyPublicationDetailSheet = lazy(() => import('./publication-detail-sheet').then((m) => ({ default: m.PublicationDetailSheet })));

export function PublicationDetailSheetLazy(props: PublicationDetailSheetProps) {
  return (
    <Suspense fallback={null}>
      <LazyPublicationDetailSheet {...props} />
    </Suspense>
  );
}
