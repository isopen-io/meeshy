/**
 * LES FILMS DE LA DÉCORATION D'AVATAR, À LEUR PREMIÈRE IMAGE (#22637).
 *
 * Un contour peut porter, au-delà de son anneau fixe, un cadre ILLUSTRÉ (`decor.back`
 * derrière l'avatar, `decor.front` au-dessus) et une couche ANIMÉE (`lottie`, dans la boîte
 * du contour, derrière l'avatar). L'image d'aperçu les dessine à leur première image
 * (`lottieStillSvg`), lus au magasin des packs par leur référence — le chargeur vérifie
 * l'empreinte. Comme sur les clients : un cadre illustré qui s'affiche REMPLACE l'anneau fixe
 * et se pose par `ringDecorFit` (`ogRingDecorPlacement`), l'avatar se réduisant avec lui ;
 * la couche animée s'ajoute à l'anneau.
 *
 * Un film que le magasin ne rend pas, qui tombe, ou qui ne se lit pas, ne se dessine pas ;
 * si AUCUN film du cadre ne se dessine, l'anneau fixe revient, seul — l'image de repli.
 */

import sharp from 'sharp';
import type { AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';
import type { PackAssetRef } from '@meeshy/shared/types/content-pack';
import { ogAuthorGeometry, ogRingDecorPlacement, type OgFrame } from './faces';
import { lottieStillSvg } from './lottieStill';

export type OgPackAssetLoader = (ref: PackAssetRef) => Promise<Buffer | null>;

export type OgDecorLayer = { readonly input: Buffer; readonly left: number; readonly top: number };

/** Ce que la décoration dessine autour de l'avatar, et à quelle échelle l'avatar se pose. */
export type OgAuthorDecor = {
  readonly back: readonly OgDecorLayer[];
  readonly front: readonly OgDecorLayer[];
  /** Le film de la couche animée, sous l'avatar, dans la boîte du contour. */
  readonly ringFilm: readonly OgDecorLayer[];
  /** L'anneau fixe se dessine-t-il ? Non, sous un cadre illustré qui s'affiche. */
  readonly fixedRing: boolean;
  /** La réduction commune de l'avatar et de son contour (1 : aucune). */
  readonly scale: number;
};

const NO_DECOR: OgAuthorDecor = { back: [], front: [], ringFilm: [], fixedRing: true, scale: 1 };

const parseJson = (bytes: Buffer): unknown => {
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return null;
  }
};

/** La première image du film `ref`, en PNG de côté `side` ; `null` si elle ne se dessine pas. */
async function filmStill(ref: PackAssetRef | undefined, side: number, load: OgPackAssetLoader): Promise<Buffer | null> {
  if (ref === undefined || side <= 0) return null;
  const bytes = await load(ref).catch(() => null);
  const svg = bytes === null ? null : lottieStillSvg(parseJson(bytes), side);
  return svg === null ? null : sharp(Buffer.from(svg)).png().toBuffer().catch(() => null);
}

const layerAt = (input: Buffer | null, left: number, top: number): readonly OgDecorLayer[] => (input === null ? [] : [{ input, left, top }]);

export async function ogAuthorDecor(ring: AvatarRingDesign | null, frame: OgFrame, load: OgPackAssetLoader): Promise<OgAuthorDecor> {
  if (ring === null) return NO_DECOR;
  const g = ogAuthorGeometry(frame);
  const decor = ring.decor;
  const place = decor === undefined ? null : ogRingDecorPlacement(frame, decor.reach);
  const [back, front] = place === null || decor === undefined
    ? [null, null]
    : await Promise.all([filmStill(decor.back, place.side, load), filmStill(decor.front, place.side, load)]);
  const illustrated = place !== null && (back !== null || front !== null);
  const scale = illustrated ? place.scale : 1;
  const box = Math.round(g.ringBox * scale);
  const boxLeft = scale === 1 ? g.ringLeft : Math.round(g.discLeft + g.disc / 2 - box / 2);
  const boxTop = scale === 1 ? g.ringTop : Math.round(g.discTop + g.disc / 2 - box / 2);
  const film = await filmStill(ring.lottie, box, load);
  return {
    back: illustrated ? layerAt(back, place.left, place.top) : [],
    front: illustrated ? layerAt(front, place.left, place.top) : [],
    ringFilm: layerAt(film, boxLeft, boxTop),
    fixedRing: !illustrated,
    scale
  };
}
