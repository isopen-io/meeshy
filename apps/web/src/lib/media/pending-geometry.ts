import { rgbaToThumbHash, thumbHashToBase64 } from './thumbhash-image';

/**
 * **LA FORME D'UNE PIÈCE EN ATTENTE** (#25136) — largeur, hauteur et, pour une
 * image, ThumbHash : ce que la bulle optimiste doit porter pour que la rangée
 * ait la MÊME hauteur avant et après l'écho du serveur (sans cela, repli
 * 300/240 puis saut à l'arrivée de l'URL servie).
 *
 * **Rien n'est décodé pour elle.** La tuile du plateau (`composer-tray.tsx`,
 * `PreviewTile`) décode déjà l'image et lit déjà les métadonnées de la vidéo
 * pour s'afficher : elle REPORTE ici ce que le navigateur y sait. Le worker de
 * `prepare-image-upload.ts` décode aussi, mais APRÈS l'envoi — la bulle est
 * construite avant, et le worker ne rend que des octets.
 *
 * Une pièce dont la tuile n'a pas encore chargé garde le repli : jamais une
 * cote inventée.
 */
export type MediaGeometry = { readonly width: number; readonly height: number; readonly thumbHash?: string };

/** L'image réduite (≤ 100 px de côté), en RGBA — la matière de `rgbaToThumbHash`. */
export type ImageSketch = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };

const known = new Map<string, MediaGeometry>();

export const geometryOf = (localId: string): MediaGeometry | undefined => known.get(localId);

export const rememberGeometry = (localId: string, geometry: MediaGeometry): void => {
  known.set(localId, geometry);
};

export const forgetGeometry = (localId: string): void => {
  known.delete(localId);
};

const THUMB_EDGE = 100;

/** L'esquisse du navigateur : l'image déjà décodée, peinte réduite sur un canevas. `null` sans canevas. */
export function browserSketch(image: HTMLImageElement): ImageSketch | null {
  if (typeof document === 'undefined') return null;
  const scale = THUMB_EDGE / Math.max(image.naturalWidth, image.naturalHeight);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) return null;
  context.drawImage(image, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  return { width, height, rgba: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength) };
}

function thumbHashOf(image: HTMLImageElement, sketch: (image: HTMLImageElement) => ImageSketch | null): string | undefined {
  try {
    const drawn = sketch(image);
    return drawn === null ? undefined : thumbHashToBase64(rgbaToThumbHash(drawn.width, drawn.height, drawn.rgba));
  } catch {
    return undefined;
  }
}

/** Appelé au `load` de la tuile d'image. Cotes à 0 (image non décodée) ⇒ rien n'est retenu. */
export function reportImageGeometry(
  localId: string,
  image: HTMLImageElement,
  sketch: (image: HTMLImageElement) => ImageSketch | null = browserSketch,
): void {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!(width > 0 && height > 0)) return;
  const thumbHash = thumbHashOf(image, sketch);
  rememberGeometry(localId, { width, height, ...(thumbHash === undefined ? {} : { thumbHash }) });
}

/** Appelé au `loadedmetadata` de la tuile vidéo. */
export function reportVideoGeometry(localId: string, video: HTMLVideoElement): void {
  const { videoWidth: width, videoHeight: height } = video;
  if (!(width > 0 && height > 0)) return;
  rememberGeometry(localId, { width, height });
}
