import type { FeedCardModel } from '@/lib/feed/card-model';
import { openPublicationImage, type PublicationImageRequest } from '@/lib/export/publication-image-store';
import { withQuickExport } from '@/lib/export/quick-export';
import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

/**
 * « IMAGER » UN RÉEL (#16333, #16393) — la baguette du rail ouvre l'ATELIER DE
 * CARTE, le même que l'entrée « Imager » du menu « … » : un réel simple y
 * arrive avec sa vidéo et son texte servi, un réel composé avec sa scène à
 * rendre en média. La demande se compose au geste ; la loi (`postImagingOf`)
 * ne se charge qu'alors.
 *
 * « IMAGER RAPIDE » (#21836) — l'appui long demande l'atelier en mode rapide,
 * l'export rapide d'un message porté à la publication. Comme iOS
 * (`MessageCardExportMenu.hasDefaultFormat`), il n'existe qu'avec un format
 * par défaut : sans lui, l'appui long ouvre l'atelier comme le toucher, où ce
 * format se choisit. Le format se lit au geste, jamais au rendu de la carte.
 */
export type ReelImageOpener = (request: PublicationImageRequest) => void;

export type ReelImagerOptions = { readonly quick?: boolean };

export function reelImager(
  open: ReelImageOpener = openPublicationImage,
  storage: () => Pick<SafeStorage, 'getItem'> = safeLocalStorage,
): (model: FeedCardModel, options?: ReelImagerOptions) => Promise<void> {
  return (model, options = {}) =>
    import('@/lib/export/publication-image').then(async ({ postImageRequestOf }) => {
      const request = postImageRequestOf(model);
      if (request === null) return;
      open(options.quick === true ? await withQuickExport(request, storage) : request);
    });
}

/** Le départ du navigateur — une référence STABLE, que la page mémoïsée du réel reçoit. */
export const imagerReel = reelImager();
