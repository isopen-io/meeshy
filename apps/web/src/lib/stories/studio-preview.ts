import type { CanvasDocument } from '@/lib/canvas/document';

import { buildPreviewCanvasDocument } from './story-document';
import type { StudioPage } from './studio-page';
import { studioPageComposition } from './studio-page-composition';

/**
 * **LE DOCUMENT D'APERÇU D'UNE PAGE** — le moteur partagé (`ScenePlayer`)
 * dessine ce que l'auteur publiera, au pixel près (mêmes styles, même largeur
 * `cqw`, même filtre par média) ; seules les ADRESSES diffèrent de la
 * publication (`studio-publish.ts`) : l'aperçu lit les URL locales.
 *
 * Sorti de `story-compose.tsx` au lot 7 (#8474) : l'écran dépassait son
 * budget, et l'aperçu est une LOI pure, pas un morceau d'écran.
 */
export function studioPreviewDocument(page: StudioPage): CanvasDocument | null {
  return buildPreviewCanvasDocument(
    studioPageComposition(page, { background: page.background?.previewUrl, overlay: page.overlay?.previewUrl, sound: page.sound?.previewUrl }),
  );
}
