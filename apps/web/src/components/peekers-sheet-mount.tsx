import { useLayoutEffect } from 'react';
import { useStore } from 'zustand/react';

import { closePeekersSheet, peekersSheetStore } from '@/lib/view/peekers-request';
import { chunkView } from '@/lib/view/retryable-chunk';

import { OptionalChunk } from './optional-chunk';

const PeekersSheet = chunkView(() => import('./peekers-sheet').then((m) => ({ default: m.PeekersSheet })));

/** L'HÔTE DE « QUI ÉPIE » (#26295) — la modale et ses textes se chargent au premier toucher ; changer d'écran la referme. */
export function PeekersSheetMount({ routeKey }: { readonly routeKey: string }) {
  const request = useStore(peekersSheetStore, (state) => state.request);
  useLayoutEffect(() => closePeekersSheet, [routeKey]);
  return request === null ? null : (
    <OptionalChunk>
      <PeekersSheet key={request.conversation.id} request={request} onClose={closePeekersSheet} />
    </OptionalChunk>
  );
}
