import type { MediaCropRect } from '@meeshy/shared/utils/media-crop';

import { pageWithBackgroundCrop, type StudioPage } from '@/lib/stories/studio-page';

/**
 * **ON PLACE SA PHOTO DANS LE CADRE** (#17266, jumelles iOS #17251 et Android
 * #17257) — sous le rond de l'avatar ou le bandeau 3:1 de la bannière, glisser
 * déplace l'image, pincer (ou la molette, ou `+` / `−`) l'agrandit.
 *
 * Le placement EST le recadrage du fond (`crop`, fractions de la source) aux
 * proportions exactes du cadre : l'image REMPLIT le cadre, donc la scène, la
 * peinture de « Terminé » et le document le lisent sans rien de neuf. Le
 * cadre reste toujours couvert : l'agrandissement ne descend jamais sous la
 * couverture, le décalage s'arrête au bord de l'image.
 *
 * `change` est CUMULÉ depuis le début du geste et se compose contre le
 * placement de DÉPART (`origin`), jamais contre l'image précédente :
 * `dx` / `dy` en fractions du cadre (vers la droite / le bas, l'image suit le
 * doigt), `zoom` multiplicatif.
 */
export type EntityPlacementChange = { readonly dx: number; readonly dy: number; readonly zoom: number };

export const ENTITY_PLACEMENT_MAX_ZOOM = 5;

const KEYBOARD_STEP = 0.02;
const KEYBOARD_STEP_LARGE = 0.1;
const KEYBOARD_ZOOM = 1.1;
const WHEEL_SENSITIVITY = 0.002;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** La couverture exacte du cadre, image entière sur son petit côté. */
function cover(imageRatio: number, frameRatio: number): { readonly width: number; readonly height: number } {
  return imageRatio >= frameRatio ? { width: frameRatio / imageRatio, height: 1 } : { width: 1, height: imageRatio / frameRatio };
}

export function placedCrop({
  imageRatio,
  frameRatio,
  origin,
  change,
}: {
  readonly imageRatio: number;
  readonly frameRatio: number;
  readonly origin: MediaCropRect | undefined;
  readonly change: EntityPlacementChange;
}): MediaCropRect {
  const base = cover(imageRatio, frameRatio);
  const start = origin === undefined ? 1 : clamp(Math.min(base.width / origin.width, base.height / origin.height), 1, ENTITY_PLACEMENT_MAX_ZOOM);
  const center = origin === undefined ? { x: 0.5, y: 0.5 } : { x: origin.x + origin.width / 2, y: origin.y + origin.height / 2 };
  const zoom = clamp(start * (Number.isFinite(change.zoom) && change.zoom > 0 ? change.zoom : 1), 1, ENTITY_PLACEMENT_MAX_ZOOM);
  const width = base.width / zoom;
  const height = base.height / zoom;
  const x = clamp(center.x - change.dx * (base.width / start), width / 2, 1 - width / 2) - width / 2;
  const y = clamp(center.y - change.dy * (base.height / start), height / 2, 1 - height / 2) - height / 2;
  return { x, y, width, height };
}

/** Le fond de la page, placé — inchangé tant que l'image n'est pas mesurée,
 * ou tournée (le recadrage se lit avant la rotation). */
export function pageWithPlacement(
  page: StudioPage,
  { frameRatio, change, origin }: { readonly frameRatio: number; readonly change: EntityPlacementChange; readonly origin?: MediaCropRect | undefined },
): StudioPage {
  const background = page.background;
  if (background === null || background.mediaType !== 'image') return page;
  if (background.aspectRatio === undefined || background.aspectRatio <= 0 || (background.rotation ?? 0) !== 0) return page;
  return pageWithBackgroundCrop(page, placedCrop({ imageRatio: background.aspectRatio, frameRatio, origin, change }));
}

/** Tout ce que le doigt fait, le clavier le fait : les flèches déplacent de
 * 2 % du cadre (10 % avec Maj), `+` / `−` agrandissent et réduisent. */
export function keyboardPlacement(key: string, shift: boolean): EntityPlacementChange | null {
  const step = shift ? KEYBOARD_STEP_LARGE : KEYBOARD_STEP;
  if (key === 'ArrowLeft') return { dx: -step, dy: 0, zoom: 1 };
  if (key === 'ArrowRight') return { dx: step, dy: 0, zoom: 1 };
  if (key === 'ArrowUp') return { dx: 0, dy: -step, zoom: 1 };
  if (key === 'ArrowDown') return { dx: 0, dy: step, zoom: 1 };
  if (key === '+' || key === '=') return { dx: 0, dy: 0, zoom: KEYBOARD_ZOOM };
  if (key === '-' || key === '−') return { dx: 0, dy: 0, zoom: 1 / KEYBOARD_ZOOM };
  return null;
}

/** La molette : vers le haut agrandit. */
export const wheelPlacement = (deltaY: number): EntityPlacementChange => ({ dx: 0, dy: 0, zoom: Math.exp(-deltaY * WHEEL_SENSITIVITY) });
