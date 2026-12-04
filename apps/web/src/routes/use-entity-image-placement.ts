import { useRef } from 'react';

import type { MediaCropRect } from '@meeshy/shared/utils/media-crop';

import { entityImageAspect, type EntityImageFormat } from '@/lib/profile/entity-image-format';
import { pageWithPlacement, type EntityPlacementChange } from '@/lib/profile/entity-image-placement';
import type { StudioPage } from '@/lib/stories/studio-page';
import type { StudioPageEdit } from '@/lib/stories/studio-page-edit';

/**
 * **LE PLACEMENT D'UNE IMAGE D'IDENTITÉ, CÔTÉ STUDIO** (#17266) — ce que les
 * gestes de la scène appellent : `begin` retient le placement de départ,
 * `move` le compose avec le geste CUMULÉ (un seul pas d'historique par geste),
 * `nudge` fait un pas isolé (flèche, molette).
 */
export type StudioPlacement = {
  readonly begin: () => void;
  readonly move: (change: EntityPlacementChange) => void;
  readonly nudge: (change: EntityPlacementChange) => void;
};

export function useEntityImagePlacement({
  format,
  page,
  editPage,
}: {
  readonly format: EntityImageFormat | undefined;
  readonly page: StudioPage;
  readonly editPage: StudioPageEdit;
}): StudioPlacement | undefined {
  const gesture = useRef<{ readonly origin: MediaCropRect | undefined; readonly key: string } | null>(null);
  const count = useRef(0);
  if (format === undefined) return undefined;
  const frameRatio = entityImageAspect(format);
  const nextKey = () => `entity-placement:${(count.current += 1)}`;
  return {
    begin: () => {
      gesture.current = { origin: page.background?.crop, key: nextKey() };
    },
    move: (change) => {
      const current = gesture.current;
      if (current === null) return;
      editPage((p) => pageWithPlacement(p, { frameRatio, change, origin: current.origin }), current.key);
    },
    nudge: (change) => editPage((p) => pageWithPlacement(p, { frameRatio, change, origin: p.background?.crop }), nextKey()),
  };
}
