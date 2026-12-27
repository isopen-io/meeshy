import type { CallDisplay } from './call-store';
import type { IncomingChoice } from './incoming-self-preview';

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

/** Le rayon de la carte au repos (`CallInAppBannerMetrics.cornerRadius`) ; il se redresse à mesure qu'elle s'étire. */
export const BANNER_CORNER_RADIUS = 28;

/**
 * `rubberBand` de `call-reduced-form.ts` (`CallElastic`), sous sa forme réduite et sur des entrées positives — écrit ici
 * parce que l'importer ferait un morceau partagé de plus à précharger par `call_overlay` (measure-weight) ; le témoin
 * tient les deux égaux.
 */
const resisted = (pulled: number, limit: number): number => (limit > 0 ? (pulled * limit) / (pulled + limit) : 0);

/** #24303 — vers le haut la carte suit le doigt jusqu'à une butée élastique ; vers le bas elle ne se déplace plus, elle s'étire. */
export const bannerDragOffset = (translation: number): number => (translation < 0 ? -resisted(-translation * 1.2, 140) : 0);

/** Le bas suit le doigt puis résiste, sans jamais dépasser la place qui reste sous la carte. */
export const bannerStretch = (translation: number, room: number): number => (translation > 0 ? resisted(translation, room) : 0);

export const bannerStretchProgress = (stretch: number, room: number): number => (room > 0 ? Math.min(Math.max(stretch / room, 0), 1) : 0);

/** La part des marges de la carte qui reste : 1 au repos, 0 à la forme de l'écran. */
export const bannerMarginScale = (progress: number): number => 1 - Math.min(Math.max(progress, 0), 1);

export const bannerCornerRadius = (progress: number): number => BANNER_CORNER_RADIUS * bannerMarginScale(progress);

export const bannerStretchRoom = (windowHeight: number, cardBottom: number): number => Math.max(windowHeight - cardBottom, 0);

/** Ce qui se découpe de la surface agrandie : ses marges, ce que le tirage n'a pas encore découvert, son rayon. */
export type BannerInsets = { readonly top: number; readonly side: number; readonly bottom: number; readonly radius: number };

export function bannerStretchInsets({ stretch, room, side, top }: { readonly stretch: number; readonly room: number; readonly side: number; readonly top: number }): BannerInsets {
  const progress = bannerStretchProgress(stretch, room);
  const scale = bannerMarginScale(progress);
  return { top: top * scale, side: side * scale, bottom: Math.max(room - stretch, 0), radius: bannerCornerRadius(progress) };
}

export const bannerClip = ({ top, side, bottom, radius }: BannerInsets): string => `inset(${top}px ${side}px ${bottom}px ${side}px round ${radius}px)`;

/** Au lâcher qui décroche : le cadre visible, dit dans les coordonnées de l'écran — l'écran d'appel en part. */
export function bannerReleasedClip(
  box: { readonly top: number; readonly left: number; readonly right: number; readonly bottom: number },
  viewport: { readonly width: number; readonly height: number },
  { top, side, bottom, radius }: BannerInsets,
): string {
  return `inset(${box.top + top}px ${viewport.width - box.right + side}px ${viewport.height - box.bottom + bottom}px ${box.left + side}px round ${radius}px)`;
}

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
 * Décroché depuis la bannière, l'appel se réduit, et la forme suit la vidéo que J'ÉMETS, pas le type annoncé (#26271 ;
 * iOS `IncomingCallAnswer`, Android `CallInAppBannerRule.landing`) : ma caméra choisie et non refusée par le navigateur
 * part ⇒ vignette ; appel audio, caméra coupée ou refusée ⇒ bandeau. Sauf sous une modale qui couvre l'écran
 * (#25914) : réduit, il se peindrait sous elle, vivant et invisible — l'écran d'appel est alors le seul point de retour
 * qui passe au-dessus (iOS : `CallReturnPoint.showsBubble`). La relève du cadre ne part que vers la vignette.
 */
export const bannerAnswerLanding = ({
  isVideo,
  choice,
  cameraRefused,
  screenCovered,
}: {
  readonly isVideo: boolean;
  readonly choice: IncomingChoice;
  readonly cameraRefused: boolean;
  readonly screenCovered: boolean;
}): Extract<CallDisplay, 'pill' | 'bubble' | 'full'> => {
  if (screenCovered) return 'full';
  return isVideo && choice.cameraOn && !cameraRefused ? 'bubble' : 'pill';
};
