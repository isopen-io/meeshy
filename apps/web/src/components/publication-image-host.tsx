import { lazy, Suspense, useState, useSyncExternalStore } from 'react';

import { useImagerSilence } from '@/lib/export/imager-door';
import { closePublicationImage, publicationImageRequest, subscribePublicationImage } from '@/lib/export/publication-image-store';
import { useViewer } from '@/lib/view/use-viewer';

/**
 * **L'HÔTE UNIQUE D'« IMAGER » UNE PUBLICATION** (#16393) — monté une fois par
 * le chrome différé, il lit la demande en cours (`openPublicationImage`) et
 * ouvre l'atelier de carte. Le menu d'un post, le rail d'un réel, celui d'une
 * story et la visionneuse d'un média de commentaire n'ont qu'à demander :
 * aucune surface ne monte sa propre feuille. L'atelier ne se télécharge qu'à
 * la première demande.
 *
 * LA VOIX DE L'ATELIER VIT ICI (#21836) : un enregistrement referme l'atelier
 * — toujours en mode rapide —, et une région démontée avec lui taisait
 * « Image enregistrée ». La région reste ; l'atelier la vide en s'ouvrant, pour
 * qu'une même issue répétée se dise de nouveau.
 */
const LazyPublicationImageSheet = lazy(() => import('@/routes/publication-image-sheet'));

export function PublicationImageHost() {
  const request = useSyncExternalStore(subscribePublicationImage, publicationImageRequest, publicationImageRequest);
  const viewer = useViewer();
  const [announcement, setAnnouncement] = useState('');
  useImagerSilence(request !== null);
  return (
    <>
      <p role="status" aria-live="polite" className="sr-only" data-publication-image-status="">
        {announcement}
      </p>
      {request === null ? null : (
        <Suspense fallback={null}>
          <LazyPublicationImageSheet key={request.key} request={request} handle={viewer.handle} announce={setAnnouncement} onClose={closePublicationImage} />
        </Suspense>
      )}
    </>
  );
}
