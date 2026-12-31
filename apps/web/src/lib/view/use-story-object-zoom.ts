import { useCallback, useRef, useState } from 'react';

import type { CanvasDocument, CanvasObject } from '@/lib/canvas/document';
import { zoomTargetAt, type ZoomCandidate } from '@/lib/stories/object-zoom';

import type { StoryZoomRequest } from './use-story-gestures';

/**
 * **LA LOUPE DU LECTEUR, CÔTÉ HÔTE** (#23000) — désigne l'objet sous le doigt
 * parmi ceux que la scène PEINT (`[data-scene-object]`, posés par
 * `SceneObjectFrame` dans l'ordre de peinture), met la story en pause et la
 * relance à la fermeture si elle jouait. Une story déjà en pause le reste :
 * fermer la loupe rend la lecture dans l'état où on l'a trouvée.
 *
 * La loupe appartient à une STORY : changée de story, elle cesse de valoir,
 * sans relancer la lecture de la suivante.
 */
export type StoryObjectZoom = {
  readonly object: CanvasObject | null;
  readonly open: boolean;
  readonly openAt: (request: StoryZoomRequest) => boolean;
  readonly close: () => void;
};

type Zoomed = { readonly storyId: string; readonly objectId: string };

function paintedCandidates(root: HTMLElement): readonly ZoomCandidate[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-scene-object][data-scene-object-id]')).flatMap((element) => {
    /* Un lien, une publication ou un lieu posés ne sont pas un dessin à grossir (#25082) : le doigt les traverse, comme la puce d'un lieu. */
    if (element.hidden || element.dataset.sceneObjectDrawn !== undefined) return [];
    const { left, top, width, height } = element.getBoundingClientRect();
    return [{ id: element.dataset.sceneObjectId ?? '', kind: element.dataset.sceneObject ?? '', rect: { left, top, width, height } }];
  });
}

function objectOf(document: CanvasDocument | null, objectId: string): CanvasObject | null {
  if (document === null) return null;
  for (const scene of document.scenes) {
    const found = scene.objects.find((object) => object.id === objectId);
    if (found !== undefined) return found;
  }
  return null;
}

export function useStoryObjectZoom(params: {
  readonly storyId: string | undefined;
  readonly document: CanvasDocument | null;
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
}): StoryObjectZoom {
  const [zoomed, setZoomed] = useState<Zoomed | null>(null);
  const resumeOnClose = useRef(false);
  const latest = useRef(params);
  latest.current = params;

  const object = zoomed !== null && zoomed.storyId === params.storyId ? objectOf(params.document, zoomed.objectId) : null;

  const openAt = useCallback((request: StoryZoomRequest): boolean => {
    const { storyId, document, paused, pause } = latest.current;
    if (storyId === undefined || document === null) return false;
    const objectId = zoomTargetAt(paintedCandidates(request.root), request.point);
    if (objectId === null || objectOf(document, objectId) === null) return false;
    resumeOnClose.current = !paused;
    if (!paused) pause();
    setZoomed({ storyId, objectId });
    return true;
  }, []);

  const close = useCallback(() => {
    setZoomed(null);
    if (resumeOnClose.current) latest.current.resume();
    resumeOnClose.current = false;
  }, []);

  return { object, open: object !== null, openAt, close };
}
