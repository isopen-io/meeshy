import { lazy, Suspense, useState } from 'react';

import { useImagerSilence } from '@/lib/export/imager-door';
import type { CommentImageRequest } from '@/routes/comment-image-sheet';

/**
 * « IMAGINE » POUR UN COMMENTAIRE, EN UN SEUL POINT D'IMPORT (#8693, motif
 * `publication-comments-sheet-lazy.tsx`) — l'atelier et son peintre ne se
 * téléchargent qu'au premier « Imager » d'un commentaire.
 *
 * LA VOIX DE L'ATELIER VIT ICI (#25596, motif `PublicationImageHost`) : en
 * mode rapide l'enregistrement referme l'atelier, et la région reste montée
 * pour dire « Image enregistrée ».
 */
const LazyCommentImageSheet = lazy(() => import('@/routes/comment-image-sheet'));

export function CommentImagePortal({ request, handle, onClose }: { readonly request: CommentImageRequest | null; readonly handle: string | null; readonly onClose: () => void }) {
  const [announcement, setAnnouncement] = useState('');
  useImagerSilence(request !== null);
  return (
    <>
      <p role="status" aria-live="polite" className="sr-only" data-comment-image-status="">
        {announcement}
      </p>
      {request === null ? null : (
        <Suspense fallback={null}>
          <LazyCommentImageSheet request={request} handle={handle} onClose={onClose} announce={setAnnouncement} />
        </Suspense>
      )}
    </>
  );
}
