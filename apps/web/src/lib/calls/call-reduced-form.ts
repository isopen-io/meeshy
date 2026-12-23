/**
 * **UN APPEL RÉDUIT N'A QU'UNE FORME, ET PASSE DE L'UNE À L'AUTRE PAR DES GESTES ÉLASTIQUES** (#24161) —
 * miroir de `CallReducedForm.swift` (`CallReducedForm`, `CallDockMorph`, `CallElastic`, `CallPillDragAxis`,
 * #24156, #24309, #24365), mêmes vecteurs. Loi PURE : la vignette et le bandeau la lisent, aucun seuil ne
 * se redéclare chez eux. Un point iOS vaut un pixel CSS.
 */

export type Frame = { readonly left: number; readonly top: number; readonly width: number; readonly height: number };

/** La poussée au-delà du bord haut, une fois la vignette à son contact, qui en fait le bandeau (#24365). */
export const DOCK_COURSE = 48;
/** La sur-course qu'un jet franc vers le haut promet au lâcher. */
export const FLICK_COURSE = 160;
/** La course du doigt qui détache le bandeau : il faut tirer avec force (#24365). */
export const UNDOCK_COURSE = 160;
/** La vignette détachée se pose juste sous le haut (fraction de la hauteur sûre). */
export const UNDOCKED_FRACTION = 0.12;
/** L'horizon de la vitesse du lâcher (`predictedEndTranslation` d'iOS), en millisecondes. */
const FLICK_HORIZON_MS = 250;

const clamp = (value: number): number => Math.min(1, Math.max(0, value));

/** La résistance des bords d'UIScrollView : de moins en moins vite, jamais plus que `dimension`. */
export function rubberBand(distance: number, dimension: number, coefficient = 0.55): number {
  if (distance <= 0 || dimension <= 0) return 0;
  return (1 - 1 / ((distance * coefficient) / dimension + 1)) * dimension;
}

export const predictedOffset = (translation: number, velocityPerMs: number): number => translation + velocityPerMs * FLICK_HORIZON_MS;

/** 0 tant que la vignette n'a pas touché le bord ; `topEdge` est son haut sous le doigt, négatif au-delà. */
export const dockProgress = (topEdge: number): number => clamp(-topEdge / DOCK_COURSE);

export function vignetteRelease({ topEdge, predictedTopEdge }: { readonly topEdge: number; readonly predictedTopEdge: number }): 'dock' | 'stay' {
  return -topEdge >= DOCK_COURSE || -predictedTopEdge >= FLICK_COURSE ? 'dock' : 'stay';
}

/** Le doigt mène la vignette jusqu'au bord (`room`, la place qui l'en sépare), puis elle résiste. */
export function elasticVerticalTranslation(translation: number, room: number): number {
  const limit = -Math.max(room, 0);
  return translation >= limit ? translation : limit - rubberBand(limit - translation, 120);
}

export const pillPullOffset = (translation: number): number => (translation > 0 ? rubberBand(translation, 80) : 0);

export function pillRelease({ translation, predicted }: { readonly translation: number; readonly predicted: number }): 'undock' | 'settle' {
  if (translation <= 0) return 'settle';
  return translation >= UNDOCK_COURSE || predicted >= UNDOCK_COURSE * 1.5 ? 'undock' : 'settle';
}

/** 1 au seuil où le lâcher détache le bandeau. */
export const pullProgress = (offset: number): number => clamp(offset / pillPullOffset(UNDOCK_COURSE));

/** Un glissé sur le bandeau se lit à son départ : vers le bas il TIRE, de côté il replie (#17731). */
export const pillDragAxis = (moved: { readonly x: number; readonly y: number }): 'pull' | 'swipe' => (moved.y > Math.abs(moved.x) ? 'pull' : 'swipe');

export function dockFrame(from: Frame, to: Frame, progress: number): Frame {
  const p = clamp(progress);
  const mix = (a: number, b: number): number => a + (b - a) * p;
  return { left: mix(from.left, to.left), top: mix(from.top, to.top), width: mix(from.width, to.width), height: mix(from.height, to.height) };
}

/** Le visage du bandeau apparaît sur la seconde moitié ; celui de la vignette s'est effacé avant (#24352). */
export const bandFaceOpacity = (progress: number): number => clamp((progress - 0.5) * 2);
export const vignetteFaceOpacity = (progress: number): number => 1 - clamp((progress - 0.25) * 4);

const BAND = { width: 320, height: 52, top: 8, margin: 8 };

/** Le cadre visé par la vignette, dans la zone sûre : la taille que le vrai bandeau a mesurée, sinon l'attendue. */
export function fallbackBand(viewport: { readonly width: number; readonly height: number }, measured: { readonly width: number; readonly height: number } | null): Frame {
  const usable = measured !== null && measured.width > 0 && measured.height > 0 ? measured : BAND;
  const width = Math.min(usable.width, viewport.width - 2 * BAND.margin);
  return { left: (viewport.width - width) / 2, top: BAND.top, width, height: usable.height };
}

type Measure = { readonly width: number; readonly height: number };

let measuredBand: Measure | null = null;

/** Le bandeau publie sa vraie taille (`CallBandGeometry`) : la vignette poussée vers le haut la vise. */
export const rememberBand = (size: Measure): void => {
  if (size.width > 0 && size.height > 0) measuredBand = size;
};

export const lastBand = (): Measure | null => measuredBand;

export type ReducedShape = 'pill' | 'bubble';

/** Un cadre que personne n'a repris au bout de ce délai ne fait partir aucune forme d'un geste oublié. */
const LEFT_FRAME_MS = 2000;

let leftFrom: { readonly to: ReducedShape; readonly frame: Frame; readonly at: number } | null = null;

/** La forme qui part laisse son cadre à celle qui arrive : elle en partira au ressort. */
export const leaveForm = (to: ReducedShape, frame: Frame, at: number = Date.now()): void => {
  leftFrom = { to, frame, at };
};

/** Le cadre laissé pour CETTE forme, une fois. */
export function takeForm(to: ReducedShape, now: number = Date.now()): Frame | null {
  if (leftFrom === null || leftFrom.to !== to) return null;
  const { frame, at } = leftFrom;
  leftFrom = null;
  return now - at > LEFT_FRAME_MS ? null : frame;
}

/** Du cadre quitté à sa place, par la transformation seule ; « Réduire les animations » : un fondu. */
export function arrivalKeyframes(from: Frame, to: Frame, reduced: boolean): Keyframe[] {
  if (reduced || to.width <= 0 || to.height <= 0) return [{ opacity: 0 }, { opacity: 1 }];
  const x = from.left + from.width / 2 - (to.left + to.width / 2);
  const y = from.top + from.height / 2 - (to.top + to.height / 2);
  return [{ transform: `translate(${x}px, ${y}px) scale(${from.width / to.width}, ${from.height / to.height})` }, { transform: 'translate(0px, 0px) scale(1, 1)' }];
}
