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
 * - un GIF ou un WebP animé garde ses images (`animated: true` de sharp), et
 *   la porte en MAJORE le nombre avant de les confier au décodeur
 *   (`stickerFrameCount`) : au-delà de `STICKER_MAX_FRAMES`, elle refuse sans
 *   rien décoder. Elle refuse encore sur le nombre que le décodeur annonce,
 *   avant de rien ré-encoder : la borne tient même si le compte se trompait ;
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
import { STICKER_WEBP_BOUNDS } from '@meeshy/shared/utils/sticker-webp-format';
import { stickerFrameCount } from './stickerFrames';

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

/** 1 250 images : une animation de sticker dure 10 s au plus, chaque image 8 ms au moins (`STICKER_WEBP_BOUNDS`). */
export const STICKER_MAX_FRAMES = Math.floor(STICKER_WEBP_BOUNDS.maxDurationMs / STICKER_WEBP_BOUNDS.minFrameDurationMs);

/** Ce que normaliser une source fait décoder : ses pixels, toutes ses images comprises, et son nombre d'images. */
export type StickerDecodingWork = { readonly pixels: number; readonly frames: number };

const NO_DECODING: StickerDecodingWork = { pixels: 0, frames: 0 };

/** Seuls un GIF et un WebP gardent leurs images ; la porte n'en décode que la première pour tout autre type. */
const animates = (sourceMime: StickerSourceMimeType): boolean => sourceMime === 'image/gif' || sourceMime === 'image/webp';

type Admission = { readonly ok: true; readonly sourceMime: StickerSourceMimeType } | { readonly ok: false; readonly reason: StickerImageRefusal };

/**
 * Ce que la porte juge AVANT le décodeur, en une lecture des octets : leur poids, leur type, et le nombre
 * d'images qu'il y lirait. Un refus ici ne coûte aucun décodage.
 */
function admitted(source: Buffer): Admission {
  if (source.length > STICKER_LIMITS.maxSourceBytes) return { ok: false, reason: 'too-large' };
  const sourceMime = stickerMimeFromSignature(source);
  if (sourceMime === null) return { ok: false, reason: 'not-an-image' };
  return stickerFrameCount(source, sourceMime) > STICKER_MAX_FRAMES ? { ok: false, reason: 'too-large' } : { ok: true, sourceMime };
}

/** Les images que le décodeur annonce : au-delà de la borne, la porte refuse avant de rien ré-encoder. */
const tooManyFrames = (pages: number | undefined): boolean => (pages ?? 1) > STICKER_MAX_FRAMES;

function encode(pipeline: Sharp, mimeType: StickerMimeType): Sharp {
  if (mimeType === 'image/gif') return pipeline.gif();
  if (mimeType === 'image/webp') return pipeline.webp({ quality: 90 });
  return pipeline.png({ compressionLevel: 9 });
}

export async function normalizeStickerImage(source: Buffer): Promise<StickerImageOutcome> {
  const admission = admitted(source);
  if ('reason' in admission) return admission;
  const { sourceMime } = admission;

  const mimeType = stickerStoredMime(sourceMime);
  const canAnimate = animates(sourceMime);

  try {
    const input = sharp(source, { animated: canAnimate, limitInputPixels: STICKER_MAX_INPUT_PIXELS });
    const meta = await input.metadata();
    if (tooManyFrames(meta.pages)) return { ok: false, reason: 'too-large' };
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
 * Ce que `normalizeStickerImage` décoderait pour ces octets (#23144) : ses pixels, toutes les images d'une
 * animation comprises, et son nombre d'images, lus dans l'en-tête sans rien décoder. Ce que la porte refuse
 * avant de décoder (une source trop lourde, des octets qui ne sont pas une image, plus d'images, comptées
 * par elle ou annoncées par le décodeur, ou plus de pixels qu'elle n'en décode) ne coûte rien et compte zéro.
 */
export async function stickerDecodingWork(source: Buffer): Promise<StickerDecodingWork> {
  const admission = admitted(source);
  if ('reason' in admission) return NO_DECODING;
  const canAnimate = animates(admission.sourceMime);
  try {
    const meta = await sharp(source, { animated: canAnimate, limitInputPixels: STICKER_MAX_INPUT_PIXELS }).metadata();
    if (tooManyFrames(meta.pages)) return NO_DECODING;
    return { pixels: (meta.width ?? 0) * (meta.height ?? 0), frames: canAnimate ? (meta.pages ?? 1) : 1 };
  } catch {
    return NO_DECODING;
  }
}
