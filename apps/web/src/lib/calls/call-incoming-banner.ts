import type { CallDisplay } from './call-store';

/**
 * **AU PREMIER PLAN, UN APPEL ENTRANT PARAÎT DANS UNE GRANDE BANNIÈRE, PAS EN PLEIN ÉCRAN** (#23184 ; iOS
 * `CallInAppBannerRule`, #23183 ; Android `CallInAppBannerRule.kt`, #23185). Loi PURE : les contrôles de la phase
 * entrante, les seuils du glissé de la poignée et la forme réduite après le décroché. La bannière et ses témoins la
 * lisent ; aucun seuil ne se redéclare ailleurs. Chargée avec la bannière, jamais avec le moteur ni l'écran d'appel.
 */

export type BannerControl = 'microphone' | 'camera' | 'filter' | 'message' | 'decline' | 'answer';

export type BannerDrag = 'open' | 'stow' | 'settle';

/** Vers le bas, ≥ 200 px ou un lancer dont la suite prévue dépasse la course de 280 px DÉCROCHE en plein écran (retour porteur, #24156). */
export const OPEN_LONG_PULL = 200;
export const OPEN_FLICK_SURPLUS = 280;
/** Vers le haut, ≥ 24 px ou une suite prévue de 80 px RANGE l'appel. */
export const STOW_COURSE = 24;
export const STOW_PREDICTED = 80;
/** L'horizon de la vitesse du lâcher, en secondes. */
export const FLICK_HORIZON_SECONDS = 0.25;

/** Les contrôles d'un appel entrant, de gauche à droite : la caméra n'existe qu'en vidéo. Mêmes vecteurs qu'iOS (`controls(phase: .incoming)`). */
export const bannerControls = (isVideo: boolean): readonly BannerControl[] => ['microphone', ...(isVideo ? (['camera'] as const) : []), 'filter', 'message', 'decline', 'answer'];

/**
 * Ce que le web dessine. Aucune isolation de la voix ne se règle avant le décroché dans un navigateur (le micro porte
 * déjà bruit, écho et gain) : le filtre d'un appel AUDIO n'aurait que des puces inertes, il ne se dessine pas — comme sur
 * Android (#25501). En vidéo, il offre les ambiances de ma caméra.
 */
export const bannerShownControls = (isVideo: boolean): readonly BannerControl[] => bannerControls(isVideo).filter((control) => isVideo || control !== 'filter');

/** La suite prévue du geste : sa course plus ce que la vitesse (px/s) parcourrait encore pendant l'horizon. */
export const bannerPredicted = (translation: number, velocityPerSecond: number): number => translation + velocityPerSecond * FLICK_HORIZON_SECONDS;

export function bannerDragOutcome(translation: number, predicted: number): BannerDrag {
  if (translation >= OPEN_LONG_PULL || predicted - translation >= OPEN_FLICK_SURPLUS) return 'open';
  if (translation <= -STOW_COURSE || predicted <= -STOW_PREDICTED) return 'stow';
  return 'settle';
}

/**
 * Décroché depuis la bannière, l'appel se réduit : audio ⇒ bandeau, vidéo ⇒ vignette (`CallReducedForm`, iOS). Sauf
 * sous une modale qui couvre l'écran (#25914) : réduit, il se peindrait sous elle, vivant et invisible — l'écran
 * d'appel est alors le seul point de retour qui passe au-dessus (iOS : `CallReturnPoint.showsBubble`).
 */
export const bannerAnswerLanding = ({ isVideo, screenCovered }: { readonly isVideo: boolean; readonly screenCovered: boolean }): Extract<CallDisplay, 'pill' | 'bubble' | 'full'> => {
  if (screenCovered) return 'full';
  return isVideo ? 'bubble' : 'pill';
};
