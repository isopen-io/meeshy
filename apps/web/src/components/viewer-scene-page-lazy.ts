import { preloadable } from '@/lib/view/preloadable';

import type { ViewerScenePageProps } from './viewer-scene-page';

/**
 * LA PAGE SCÈNE DE LA VISIONNEUSE, À LA DEMANDE (#21663) — seule la galerie
 * de scènes d'une publication (`scene-fullscreen-gallery.tsx`) en ouvre une :
 * la visionneuse d'une photo ou d'une vidéo ne paie plus ses octets. La
 * galerie la précharge avec la visionneuse (au doigt posé sur la carte), si
 * bien que la page se rend au premier rendu et que l'ouverture depuis la carte
 * grandit sans attendre.
 */
export const lazyViewerScenePage = preloadable<ViewerScenePageProps>(() => import('./viewer-scene-page').then((module) => ({ default: module.ViewerScenePage })));
