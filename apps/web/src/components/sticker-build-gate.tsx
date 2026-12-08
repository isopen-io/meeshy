import { Suspense, lazy } from 'react';

import { closeStickerBuild, useStickerBuildRequest } from '@/lib/stickers/sticker-build-request';

const StickerBuildSheet = lazy(() => import('./sticker-build-sheet').then((m) => ({ default: m.StickerBuildSheet })));

/** La feuille « Construire un sticker » (#22985), montée seulement quand le menu d'un message l'a demandée. */
export function StickerBuildGate({ announce }: { readonly announce: (message: string) => void }) {
  const subject = useStickerBuildRequest();
  if (subject === null) return null;
  return (
    <Suspense fallback={null}>
      <StickerBuildSheet subject={subject} onClose={closeStickerBuild} announce={announce} />
    </Suspense>
  );
}
