/**
 * L'ÉCART ENTRE DEUX IMAGES D'UN STICKER (#23144) — pur, sur des pixels RGBA
 * non prémultipliés. C'est le juge de parité des films (`../sticker-lottie/parity.ts`)
 * hors du navigateur : chaque image est posée sur DEUX fonds opaques, un clair
 * et un sombre, et un pixel s'écarte quand la moyenne de ses trois canaux
 * dépasse 40 (sur 255) sur l'un ou l'autre. Un seul fond a une couleur
 * aveugle : un liseré blanc perdu ne s'écarte que de 35 sur le fond clair.
 *
 * `ratio` compte tous ces pixels ; `solid` ne garde que ceux dont les quatre
 * voisins s'écartent aussi : un liseré d'un pixel en sort, une pièce perdue,
 * décalée ou mal peinte y reste. Ici, l'écart mesure ce que la compression d'un
 * WebP a coûté au dessin rendu par le navigateur.
 */

export type PixelGap = { readonly ratio: number; readonly solid: number };

const GROUNDS: readonly (readonly [number, number, number])[] = [
  [0xc8, 0xdc, 0xf0],
  [0x1c, 0x2a, 0x44],
];
const THRESHOLD = 40;

const channel = (image: Uint8Array, at: number): number => image[at] ?? 0;

/** L'écart d'un pixel : la plus grande moyenne des trois canaux, sur l'un des deux fonds. */
function pixelApart(a: Uint8Array, b: Uint8Array, at: number): boolean {
  const alphaA = channel(a, at + 3) / 255;
  const alphaB = channel(b, at + 3) / 255;
  return GROUNDS.some((ground) => {
    const spread = ground.reduce((total, tone, k) => {
      const onA = channel(a, at + k) * alphaA + tone * (1 - alphaA);
      const onB = channel(b, at + k) * alphaB + tone * (1 - alphaB);
      return total + Math.abs(onA - onB);
    }, 0);
    return spread / 3 > THRESHOLD;
  });
}

export function pixelGap(a: Uint8Array, b: Uint8Array, size: number): PixelGap {
  const pixels = size * size;
  if (a.length !== pixels * 4 || b.length !== pixels * 4) throw new Error(`écart de pixels : deux images de taille ${size} × ${size} attendues`);
  const apart = Uint8Array.from({ length: pixels }, (_, pixel) => (pixelApart(a, b, pixel * 4) ? 1 : 0));
  const isApart = (x: number, y: number): boolean => apart[y * size + x] === 1;
  let off = 0;
  let solid = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!isApart(x, y)) continue;
      off += 1;
      const inner = x > 0 && y > 0 && x < size - 1 && y < size - 1;
      if (inner && isApart(x - 1, y) && isApart(x + 1, y) && isApart(x, y - 1) && isApart(x, y + 1)) solid += 1;
    }
  }
  return { ratio: off / pixels, solid: solid / pixels };
}

/** La somme des écarts de chaque canal : 0 entre deux images identiques. */
export function imageDistance(a: Uint8Array, b: Uint8Array): number {
  let total = 0;
  for (let at = 0; at < Math.max(a.length, b.length); at += 1) total += Math.abs(channel(a, at) - channel(b, at));
  return total;
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));

/** Toutes les images sont-elles identiques ? Une suite d'une image l'est. */
export const sameImages = (images: readonly Uint8Array[]): boolean => images.every((image) => sameBytes(image, images[0] ?? image));

/** La part de la toile que l'image couvre : chaque pixel dont l'alpha n'est pas nul. */
export function inkOf(image: Uint8Array): number {
  const pixels = image.length / 4;
  let inked = 0;
  for (let at = 3; at < image.length; at += 4) if (channel(image, at) > 0) inked += 1;
  return pixels === 0 ? 0 : inked / pixels;
}

/**
 * Sous ce rapport à la plus pleine des images, le repos ne montre pas le dessin.
 * Mesuré le 2026-12-11 sur les 407 dessins : dix repos couvrent au plus 22 %
 * de leur image la plus pleine (un tracé caché, un cœur qui se dessine autour
 * d'initiales), et tous les autres au moins 48 % (un soulignement qui se
 * dessine sous un mot déjà là).
 */
const REST_SHARE = 1 / 3;

/**
 * L'image à laquelle la boucle se compare pour choisir son départ : la pose de
 * repos, celle de « Réduire les animations ». Un dessin dont le trait part
 * caché (un tracé qui se dessine) n'a pas de vrai repos : quand le repos
 * couvre moins du tiers de la plus pleine des images, la boucle commence sur
 * celle-ci, la première à couverture égale. La première image est celle que
 * voit qui ne lit pas l'animation : elle montre le dessin.
 */
export function restReference(rest: Uint8Array, frames: readonly Uint8Array[]): Uint8Array {
  const fullest = frames.reduce<{ readonly frame: Uint8Array; readonly ink: number }>(
    (best, frame) => {
      const ink = inkOf(frame);
      return ink > best.ink ? { frame, ink } : best;
    },
    { frame: rest, ink: 0 },
  );
  return inkOf(rest) >= fullest.ink * REST_SHARE ? rest : fullest.frame;
}
