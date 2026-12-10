/**
 * Normalisation SERVEUR d'une image qui devient un sticker (#7938).
 *
 * Le client normalise déjà (le web réduit au carré de 512 px avant
 * d'envoyer), mais la passerelle ne s'y fie pas : c'est elle qui garde le
 * fichier, et un client peut envoyer n'importe quoi. Ce module est la seule
 * porte d'entrée des octets d'un sticker :
 *
 * - le type se lit dans les OCTETS (`stickerMimeFromSignature`), jamais dans
 *   ce que déclare la requête ;
 * - l'image est RÉ-ENCODÉE, toujours : c'est ce qui retire EXIF/GPS d'une
 *   photo collée et ce qui garantit qu'un fichier gardé est une image lisible ;
 * - un GIF ou un WebP animé garde ses images (`animated: true` de sharp) ;
 * - le côté le plus long est ramené à `STICKER_LIMITS.maxEdge`, ratio gardé ;
 * - le poids est jugé APRÈS normalisation : une capture d'écran de 4 Mo
 *   devient un sticker de quelques dizaines de Ko et passe.
 */
import sharp, { type Sharp } from 'sharp';
import {
  STICKER_LIMITS,
  stickerFitWithin,
  stickerMimeFromSignature,
  stickerStoredMime,
  type StickerMimeType,
  type StickerSourceMimeType,
} from '@meeshy/shared/types/sticker-definition';

export type NormalizedStickerImage = {
  readonly bytes: Buffer;
  readonly mimeType: StickerMimeType;
  readonly width: number;
  readonly height: number;
  readonly animated: boolean;
};

export type StickerImageRefusal = 'not-an-image' | 'too-large';

export type StickerImageOutcome =
  | { readonly ok: true; readonly image: NormalizedStickerImage }
  | { readonly ok: false; readonly reason: StickerImageRefusal };

/** 40 Mpx, toutes les images d'une animation comprises : au-delà, décoder coûterait plus de mémoire qu'un sticker n'en vaut. */
export const STICKER_MAX_INPUT_PIXELS = 40_000_000;

/** Seuls un GIF et un WebP gardent leurs images ; la porte n'en décode que la première pour tout autre type. */
const animates = (sourceMime: StickerSourceMimeType): boolean => sourceMime === 'image/gif' || sourceMime === 'image/webp';

function encode(pipeline: Sharp, mimeType: StickerMimeType): Sharp {
  if (mimeType === 'image/gif') return pipeline.gif();
  if (mimeType === 'image/webp') return pipeline.webp({ quality: 90 });
  return pipeline.png({ compressionLevel: 9 });
}

export async function normalizeStickerImage(source: Buffer): Promise<StickerImageOutcome> {
  if (source.length > STICKER_LIMITS.maxSourceBytes) return { ok: false, reason: 'too-large' };
  const sourceMime = stickerMimeFromSignature(source);
  if (sourceMime === null) return { ok: false, reason: 'not-an-image' };

  const mimeType = stickerStoredMime(sourceMime);
  const canAnimate = animates(sourceMime);

  try {
    const input = sharp(source, { animated: canAnimate, limitInputPixels: STICKER_MAX_INPUT_PIXELS });
    const meta = await input.metadata();
    const pages = meta.pages ?? 1;
    const frameHeight = meta.pageHeight ?? meta.height;
    if (meta.width === undefined || frameHeight === undefined) return { ok: false, reason: 'not-an-image' };

    const fit = stickerFitWithin({ width: meta.width, height: frameHeight });
    const oriented = pages > 1 ? input : input.rotate();
    const resized = fit.width === meta.width && fit.height === frameHeight
      ? oriented
      : oriented.resize(fit.width, fit.height, { fit: 'inside' });
    const { data, info } = await encode(resized, mimeType).toBuffer({ resolveWithObject: true });

    if (data.length > STICKER_LIMITS.maxBytes) return { ok: false, reason: 'too-large' };
    return {
      ok: true,
      image: {
        bytes: data,
        mimeType,
        width: info.width,
        height: info.pageHeight ?? info.height,
        animated: pages > 1,
      },
    };
  } catch {
    return { ok: false, reason: 'not-an-image' };
  }
}

/**
 * Les pixels que `normalizeStickerImage` décoderait pour ces octets, toutes les images d'une animation
 * comprises, lus dans l'en-tête sans rien décoder (#23144). Ce que la porte refuse avant de décoder (une
 * source trop lourde, des octets qui ne sont pas une image, plus de pixels qu'elle n'en décode) ne coûte
 * rien et compte zéro.
 */
export async function stickerSourcePixels(source: Buffer): Promise<number> {
  if (source.length > STICKER_LIMITS.maxSourceBytes) return 0;
  const sourceMime = stickerMimeFromSignature(source);
  if (sourceMime === null) return 0;
  try {
    const meta = await sharp(source, { animated: animates(sourceMime), limitInputPixels: STICKER_MAX_INPUT_PIXELS }).metadata();
    return (meta.width ?? 0) * (meta.height ?? 0);
  } catch {
    return 0;
  }
}
