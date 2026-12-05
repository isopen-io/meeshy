import { lazy, Suspense } from 'react';

import type { PublicationActSheetProps } from './publication-act-sheets';

const LazySheet = lazy(() => import('./publication-act-sheets'));

export function PublicationActSheetLazy(props: PublicationActSheetProps) {
  return (
    <Suspense fallback={null}>
      <LazySheet {...props} />
    </Suspense>
  );
}
