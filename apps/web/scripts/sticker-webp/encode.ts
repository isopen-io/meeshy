/**
 * L'ENCODAGE D'UN WEBP DE STICKER (#23144) — des images RGBA rendues par le
 * navigateur vers un fichier que le juge de la décision admet
 * (`judgeStickerWebp`, décision #23141, § 3) : 512 px, 100 Ko en fixe, 500 Ko
 * en animé, aucune métadonnée.
 *
 * L'encodeur est celui de la passerelle (sharp, libvips et libwebp épinglés par
 * le fichier de verrouillage), chargé depuis `services/gateway` comme le fait
 * `../check-glory-frames.ts` : le web n'en dépend pas pour se construire. Il
 * travaille sur UN fil (`concurrency(1)`) : les mêmes images rendent les mêmes
 * octets. Ses versions se gravent dans l'index, pour qu'un rejeu sur un autre
 * outillage dise pourquoi ses octets diffèrent.
 *
 * L'image est encodée avec perte, transparence SANS perte (le liseré d'une
 * découpe reste net), sous-échantillonnage soigné des couleurs. Deux images
 * identiques qui se suivent n'en font qu'une, de leurs deux durées : c'est
 * libwebp qui les fusionne, et la lecture d'un WebP se fait donc par sa ligne
 * de temps, jamais par le rang d'une image.
 *
 * L'ÉCHELLE (`fitLadder`) : la première marche dont le fichier tient dans le
 * plafond gagne. Un refus que la légèreté ne corrige pas (taille, métadonnée,
 * durée) arrête l'échelle : ce n'est pas en baissant la qualité qu'on le règle.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { STICKER_WEBP_BOUNDS, judgeStickerWebp, type StickerWebpBounds, type StickerWebpImage, type StickerWebpRefusal } from '@meeshy/shared/utils/sticker-webp-format';

import { inkOf } from './pixels';

type SharpInfo = { readonly width: number; readonly height: number; readonly channels: number };
type SharpMetadata = { readonly width?: number; readonly pages?: number; readonly pageHeight?: number; readonly delay?: readonly number[] };
type SharpImage = {
  readonly webp: (options: Readonly<Record<string, unknown>>) => SharpImage;
  readonly ensureAlpha: () => SharpImage;
  readonly raw: () => SharpImage;
  readonly metadata: () => Promise<SharpMetadata>;
  readonly toBuffer: {
    (): Promise<Buffer>;
    (options: { readonly resolveWithObject: true }): Promise<{ readonly data: Buffer; readonly info: SharpInfo }>;
  };
};
type Sharp = ((input: Buffer, options?: Readonly<Record<string, unknown>>) => SharpImage) & {
  readonly concurrency: (threads: number) => number;
  readonly versions: Readonly<Record<string, string | undefined>>;
};

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
/* L'encodeur de la passerelle, décrit par ce qu'on en appelle (le web ne charge pas ses types). */
const sharp = createRequire(join(ROOT, 'services', 'gateway', 'package.json'))('sharp') as Sharp;
sharp.concurrency(1);

/**
 * Ce que l'encodeur fait de chaque image, quelle que soit la marche. L'effort
 * 6 allège de 5 % et encode une animation 40 à 80 fois plus lentement (125 s
 * au lieu de 1,6 s pour `instants/itineraire-carte`, mesuré le 2026-12-11) :
 * l'effort 4 reste.
 */
const ENCODER = { effort: 4, alphaQuality: 100, smartSubsample: true } as const;

export type LadderStep = { readonly fps: number; readonly quality: number };

export const encoderVersions = (): { readonly sharp: string; readonly libwebp: string } => ({
  sharp: sharp.versions['sharp'] ?? 'inconnue',
  libwebp: sharp.versions['webp'] ?? 'inconnue',
});

export type WebpFrames = {
  readonly frames: readonly Uint8Array[];
  /** La durée de chaque image, en millisecondes ; ignorée pour une image seule. */
  readonly delays: readonly number[];
  readonly size: number;
  readonly quality: number;
};

export async function encodeStickerWebp(o: WebpFrames): Promise<Uint8Array> {
  const bytesPerFrame = o.size * o.size * 4;
  if (o.frames.length === 0 || o.frames.some((frame) => frame.byteLength !== bytesPerFrame)) throw new Error(`encodage WebP : des images de taille ${o.size} × ${o.size} attendues`);
  if (o.delays.length !== o.frames.length) throw new Error(`encodage WebP : une durée par image attendue (${o.delays.length} pour ${o.frames.length})`);
  const animated = o.frames.length > 1;
  const pixels = Buffer.concat(o.frames.map((frame) => Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength)));
  const input = sharp(pixels, { raw: { width: o.size, height: o.size * o.frames.length, channels: 4, ...(animated ? { pageHeight: o.size } : {}) } });
  const encoded = await input.webp({ ...ENCODER, quality: o.quality, ...(animated ? { loop: 0, delay: [...o.delays] } : {}) }).toBuffer();
  return new Uint8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength);
}

/** Une prise de vue PNG du navigateur, en pixels RGBA non prémultipliés, à la taille de la scène. */
export async function pngPixels(png: Uint8Array, size: number): Promise<Uint8Array> {
  const { data, info } = await sharp(Buffer.from(png.buffer, png.byteOffset, png.byteLength)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== size || info.height !== size || info.channels !== 4) throw new Error(`prise de vue : ${info.width} × ${info.height} au lieu de la taille ${size} × ${size}`);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

export type DecodedWebp = {
  /** Chaque image, RGBA non prémultipliée, de la taille de la toile. */
  readonly frames: readonly Uint8Array[];
  /** La durée de chaque image ; `[0]` pour une image fixe. */
  readonly delays: readonly number[];
};

/** Les images d'un WebP, telles qu'un lecteur les compose sur sa toile. */
export async function decodeStickerWebp(bytes: Uint8Array, size: number): Promise<DecodedWebp> {
  const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const metadata = await sharp(input, { animated: true }).metadata();
  const { data, info } = await sharp(input, { animated: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const pages = metadata.pages ?? 1;
  if (info.width !== size || info.height !== size * pages || info.channels !== 4) throw new Error(`décodage WebP : ${info.width} × ${info.height} pour ${pages} image(s) de ${size} px`);
  const frameBytes = size * size * 4;
  return {
    frames: Array.from({ length: pages }, (_, page) => new Uint8Array(data.buffer, data.byteOffset + page * frameBytes, frameBytes)),
    delays: pages > 1 ? [...(metadata.delay ?? [])] : [0],
  };
}

/** La part de la toile que la première image couvre (alpha non nul) : un rendu vide se voit, même admis par le juge. */
export async function firstFrameInk(bytes: Uint8Array): Promise<number> {
  const { data } = await sharp(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return inkOf(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
}

export type Fitted =
  | { readonly ok: true; readonly step: number; readonly bytes: Uint8Array; readonly image: StickerWebpImage }
  | { readonly ok: false; readonly step: number; readonly refusals: readonly StickerWebpRefusal[] };

/** La première marche de l'échelle dont le fichier est admis ; sinon les refus qui l'ont arrêtée. */
export async function fitLadder(
  ladder: readonly LadderStep[],
  attempt: (step: LadderStep) => Promise<Uint8Array>,
  bounds: StickerWebpBounds = STICKER_WEBP_BOUNDS,
): Promise<Fitted> {
  let last: Fitted = { ok: false, step: -1, refusals: [] };
  for (const [index, step] of ladder.entries()) {
    const bytes = await attempt(step);
    const verdict = judgeStickerWebp(bytes, bounds);
    if (verdict.ok) return { ok: true, step: index, bytes, image: verdict.image };
    last = { ok: false, step: index, refusals: verdict.refusals };
    if (!verdict.refusals.every((refusal) => refusal.reason === 'too-heavy')) return last;
  }
  return last;
}
