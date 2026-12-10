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
 *
 * ## La porte d'une image publiée dans un pack (#23143)
 *
 * `convertToStickerWebp` est l'autre porte de ce module : celle des images
 * d'un pack, de Meeshy comme d'un tiers, que le portail des actifs
 * (`stickerAssetGate.ts`) ouvre. Elle ne rend que du WebP :
 *
 * - PNG, PNG animé (APNG), GIF, JPEG, WebP et HEIC entrent, reconnus à leurs
 *   octets (`stickerImageKind`) ;
 * - l'image est DÉCODÉE en pixels, puis encodée depuis eux seuls : aucune
 *   métadonnée ne survit (EXIF, XMP, profil ICC, texte d'un PNG), ni une
 *   couleur cachée sous une transparence totale ;
 * - une animation reste animée, image par image, avec ses durées et ses
 *   boucles. Un APNG se compose ici, que sharp ne sait pas animer ; un HEIC
 *   passe par `heif-convert`, que sharp ne sait pas lire. Un HEIC animé, ou qui
 *   porte plusieurs images, n'est pas encore pris en charge (`unsupported`) :
 *   la porte ne publie jamais une autre image que celle qu'on voit ;
 * - le côté le plus long est ramené à 512 ;
 * - le poids tient sous 100 Ko en fixe, 500 Ko en animé, jugé par le juge du
 *   format sur le fichier ÉCRIT (une animation dont les images se confondent
 *   devient une image fixe, et pèse comme elle) : la porte encode sans perte et
 *   à 90, garde le plus léger, puis descend la qualité jusqu'à 40, et refuse
 *   au-delà ;
 * - ce qu'elle décode est borné AVANT de décoder : le poids de la source, son
 *   nombre d'images, leurs pixels, la durée de l'animation ;
 * - elle convertit UNE image à la fois, dans l'ordre d'arrivée : décoder et
 *   encoder une animation tiennent jusqu'à des centaines de mégaoctets, que
 *   deux déposants ne doublent pas ; et chaque conversion a son temps, au-delà
 *   duquel l'encodeur est arrêté et l'image refusée (`too-complex`, `timeout`).
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import sharp, { type Metadata, type OverlayOptions, type Sharp } from 'sharp';
import {
  STICKER_LIMITS,
  stickerFitWithin,
  stickerMimeFromSignature,
  stickerStoredMime,
  type StickerMimeType,
  type StickerSourceMimeType,
} from '@meeshy/shared/types/sticker-definition';
import { STICKER_WEBP_BOUNDS, judgeStickerWebp, type StickerWebpRefusal } from '@meeshy/shared/utils/sticker-webp-format';
import { KeyedMutex } from '../../utils/keyed-mutex';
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

// ── La porte d'une image publiée dans un pack (#23143) ───────────────────

/** Ce que la porte d'un pack reconnaît dans les octets : la forme d'une image, et si un PNG s'anime. */
export type StickerImageKind = 'png' | 'apng' | 'gif' | 'jpeg' | 'webp' | 'heic';

export const STICKER_WEBP_CONVERSION_REFUSAL_REASONS = ['not-an-image', 'unsupported', 'too-complex', 'too-heavy', 'too-long'] as const;

export type StickerWebpConversionRefusalReason = (typeof STICKER_WEBP_CONVERSION_REFUSAL_REASONS)[number];

export type StickerWebpConversionRefusal = {
  readonly reason: StickerWebpConversionRefusalReason;
  readonly found?: number | string;
  readonly limit?: number;
};

export type StickerWebpConversion =
  | { readonly ok: true; readonly bytes: Buffer }
  | { readonly ok: false; readonly refusals: readonly StickerWebpConversionRefusal[] };

/** `heif-convert` manque à la machine : une panne d'installation, jamais le refus d'une image. */
export class StickerImageConverterUnavailableError extends Error {
  constructor(cause: unknown) {
    super('heif-convert est introuvable');
    Object.assign(this, { cause });
  }
}

class Unconvertible {
  constructor(readonly refusal: StickerWebpConversionRefusal) {}
}

const unconvertible = (reason: StickerWebpConversionRefusalReason, more: { readonly found?: number | string; readonly limit?: number } = {}): Unconvertible =>
  new Unconvertible({ reason, ...more });

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
/** Le reniflage cherche `acTL` dans les premiers blocs d'un PNG, avant son image ; au-delà, le PNG est lu fixe. */
const SNIFFED_PNG_CHUNKS = 64;
const HEVC_BRANDS: ReadonlySet<string> = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx']);
const MAX_FTYP_BYTES = 256;

const pngAnimates = (source: Buffer, at: number = PNG_SIGNATURE.length, seen = 0): boolean => {
  if (seen >= SNIFFED_PNG_CHUNKS || at + 8 > source.length) return false;
  const type = source.toString('latin1', at + 4, at + 8);
  if (type === 'acTL' || type === 'IDAT') return type === 'acTL';
  return pngAnimates(source, at + 12 + source.readUInt32BE(at), seen + 1);
};

/** Les marques d'un fichier HEIF : la principale, puis les compatibles. */
function heifBrands(source: Buffer): readonly string[] {
  const size = source.length >= 16 && source.toString('latin1', 4, 8) === 'ftyp' ? source.readUInt32BE(0) : 0;
  if (size < 16 || size > Math.min(source.length, MAX_FTYP_BYTES) || size % 4 !== 0) return [];
  const brandAt = (at: number): string => source.toString('latin1', at, at + 4);
  return [brandAt(8), ...Array.from({ length: (size - 16) / 4 }, (_, index) => brandAt(16 + index * 4))];
}

/** La forme d'une image, lue dans ses seuls octets ; `null` pour ce qui n'en est pas une que la porte reçoit. */
export function stickerImageKind(source: Buffer): StickerImageKind | null {
  if (source.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return pngAnimates(source) ? 'apng' : 'png';
  const head = source.toString('latin1', 0, 12);
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'gif';
  if (JPEG_SIGNATURE.equals(source.subarray(0, JPEG_SIGNATURE.length))) return 'jpeg';
  if (head.length === 12 && head.startsWith('RIFF') && head.endsWith('WEBP')) return 'webp';
  return heifBrands(source).some((brand) => HEVC_BRANDS.has(brand)) ? 'heic' : null;
}

/** Les images d'un sticker décodées en RVBA, l'une sous l'autre, chacune dans la toile de 512. */
type Strip = {
  readonly pixels: Buffer;
  readonly width: number;
  readonly frameHeight: number;
  readonly frames: number;
  /** La durée de chaque image, en millisecondes ; vide pour une image fixe. */
  readonly delays: readonly number[];
  readonly loop: number;
};

const FIT_BOX = { width: STICKER_WEBP_BOUNDS.maxSide, height: STICKER_WEBP_BOUNDS.maxSide, fit: 'inside', withoutEnlargement: true } as const;

/** Ce que décoder coûtera, jugé avant de décoder : le nombre d'images, puis tous leurs pixels. */
function checkWork(frames: number, pixels: number): void {
  if (frames > STICKER_MAX_FRAMES) throw unconvertible('too-complex', { found: frames, limit: STICKER_MAX_FRAMES });
  if (pixels > STICKER_MAX_INPUT_PIXELS) throw unconvertible('too-complex', { found: pixels, limit: STICKER_MAX_INPUT_PIXELS });
}

/** La durée d'une image comme les navigateurs la jouent : 10 ms ou moins valent 100 ms. */
const played = (ms: number): number => (ms > 10 ? ms : 100);

/** Les durées d'une animation de plus d'une image, qui ne dure pas plus de dix secondes ; aucune pour une image fixe. */
function timed(delays: readonly number[]): readonly number[] {
  if (delays.length < 2) return [];
  const total = delays.reduce((sum, ms) => sum + ms, 0);
  if (total > STICKER_WEBP_BOUNDS.maxDurationMs) throw unconvertible('too-long', { found: total, limit: STICKER_WEBP_BOUNDS.maxDurationMs });
  return delays;
}

type StripSize = { readonly width: number; readonly frameHeight: number; readonly frames: number; readonly channels: number };

/**
 * Sous un pixel tout à fait transparent, la couleur devient noire : ce qu'une transparence cache ne se publie
 * pas, et l'encodeur avec perte en garderait une trace. Les pixels viennent d'être décodés pour cette seule
 * conversion ; ils se nettoient en place, sans un second tampon de leur taille.
 */
function clearedUnderTransparency(pixels: Buffer): Buffer {
  for (let alpha = 3; alpha < pixels.length; alpha += 4) {
    if (pixels[alpha] === 0) {
      pixels[alpha - 3] = 0;
      pixels[alpha - 2] = 0;
      pixels[alpha - 1] = 0;
    }
  }
  return pixels;
}

function stripOf(pixels: Buffer, size: StripSize, timing: { readonly delays: readonly number[]; readonly loop: number }): Strip {
  const expected = size.width * size.frameHeight * size.frames * 4;
  if (size.channels !== 4 || size.frameHeight <= 0 || pixels.length !== expected) throw unconvertible('not-an-image');
  return { pixels: clearedUnderTransparency(pixels), width: size.width, frameHeight: size.frameHeight, frames: size.frames, ...timing };
}

const frameDelays = (meta: Metadata, frames: number): readonly number[] =>
  timed(Array.from({ length: frames }, (_, index) => played(meta.delay?.[index] ?? 0)));

/** Une image que sharp lit seul : PNG, JPEG, GIF, WebP, et le PNG qu'écrit `heif-convert`. */
async function sharpStrip(source: Buffer, o: { readonly animated: boolean; readonly orient: boolean }): Promise<Strip> {
  const meta = await sharp(source, { animated: o.animated, limitInputPixels: false }).metadata();
  const frames = meta.pages ?? 1;
  const frameHeight = meta.pageHeight ?? meta.height;
  if (meta.width === undefined || frameHeight === undefined) throw unconvertible('not-an-image');
  checkWork(frames, meta.width * frameHeight * frames);
  const delays = frameDelays(meta, frames);
  const input = sharp(source, { animated: o.animated, limitInputPixels: STICKER_MAX_INPUT_PIXELS });
  const oriented = o.orient && frames === 1 ? input.rotate() : input;
  const { data, info } = await oriented.resize(FIT_BOX).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const size = { width: info.width, frameHeight: frames > 1 ? (info.pageHeight ?? 0) : info.height, frames, channels: info.channels };
  return stripOf(data, size, { delays, loop: meta.loop ?? 0 });
}

/** Un GIF ou un WebP : ses images, comptées par la porte avant que le décodeur ne les lise. */
async function animatedStrip(source: Buffer, mime: 'image/gif' | 'image/webp'): Promise<Strip> {
  const counted = stickerFrameCount(source, mime);
  if (counted > STICKER_MAX_FRAMES) throw unconvertible('too-complex', { found: counted, limit: STICKER_MAX_FRAMES });
  return sharpStrip(source, { animated: true, orient: true });
}

// ── APNG : la porte compose elle-même ce que sharp ne lit que fixe ──────

type PngChunk = { readonly type: string; readonly data: Buffer };

/** Une animation de 1 250 images, chacune rangée en plusieurs blocs, tient largement sous ce compte. */
const MAX_APNG_CHUNKS = 8 * 1024;
/** Les blocs qui disent comment lire les couleurs d'une image : chaque image composée les reçoit. */
const COLOUR_CHUNKS: ReadonlySet<string> = new Set(['PLTE', 'tRNS', 'iCCP', 'sRGB', 'gAMA', 'cHRM', 'sBIT']);
const KNOWN_CRITICAL: ReadonlySet<string> = new Set(['PLTE', 'IDAT', 'IEND']);
const DISPOSE_NONE = 0;
const DISPOSE_PREVIOUS = 2;
const BLEND_SOURCE = 0;

/** Les blocs d'un PNG jusqu'à `IEND`, chacun vérifié par sa somme de contrôle. */
function pngChunks(source: Buffer): readonly PngChunk[] {
  const chunks: PngChunk[] = [];
  for (let at = PNG_SIGNATURE.length; chunks.at(-1)?.type !== 'IEND'; ) {
    if (chunks.length >= MAX_APNG_CHUNKS) throw unconvertible('too-complex', { limit: MAX_APNG_CHUNKS });
    if (at + 12 > source.length) throw unconvertible('not-an-image');
    const end = at + 12 + source.readUInt32BE(at);
    if (end > source.length || crc32(source.subarray(at + 4, end - 4)) !== source.readUInt32BE(end - 4)) throw unconvertible('not-an-image');
    chunks.push({ type: source.toString('latin1', at + 4, at + 8), data: source.subarray(at + 8, end - 4) });
    at = end;
  }
  return chunks;
}

type Phase = 'header' | 'image' | 'after';
/** Où en est la lecture : avant l'image, dans ses `IDAT` consécutifs, après eux ; le prochain numéro de séquence ; ce qui nourrit l'image en cours. */
type Order = { readonly phase: Phase; readonly sequence: number; readonly animated: boolean; readonly fed: 'none' | 'IDAT' | 'fdAT' };

const START: Order = { phase: 'header', sequence: 0, animated: false, fed: 'none' };

const phaseAfter = (phase: Phase, type: string): Phase | null => {
  if (type !== 'IDAT') return phase === 'image' ? 'after' : phase;
  return phase === 'after' ? null : 'image';
};

const sequenceOf = (chunk: PngChunk): number => (chunk.data.length >= 4 ? chunk.data.readUInt32BE(0) : -1);

type Step = (order: Order, chunk: PngChunk, phase: Phase) => Order | null;

/** Ce que chaque bloc de l'animation exige de sa place : `acTL` avant l'image, des séquences qui se suivent, `fdAT` après un `fcTL` qui l'attend. */
const STEPS: ReadonlyMap<string, Step> = new Map<string, Step>([
  ['IHDR', () => null],
  ['acTL', (order, chunk, phase) => (phase === 'header' && !order.animated && chunk.data.length === 8 ? { ...order, animated: true } : null)],
  [
    'fcTL',
    (order, chunk, phase) =>
      order.animated && chunk.data.length === 26 && sequenceOf(chunk) === order.sequence
        ? { ...order, phase, sequence: order.sequence + 1, fed: phase === 'header' ? 'IDAT' : 'fdAT' }
        : null,
  ],
  [
    'fdAT',
    (order, chunk, phase) =>
      phase === 'after' && order.fed === 'fdAT' && chunk.data.length > 4 && sequenceOf(chunk) === order.sequence
        ? { ...order, phase, sequence: order.sequence + 1 }
        : null,
  ],
  ['IDAT', (order, _chunk, phase) => (order.animated ? { ...order, phase } : null)],
]);

const isCritical = (type: string): boolean => (type.charCodeAt(0) & 0x20) === 0;

function ordered(order: Order | null, chunk: PngChunk): Order | null {
  const phase = order === null ? null : phaseAfter(order.phase, chunk.type);
  if (order === null || phase === null) return null;
  const step = STEPS.get(chunk.type);
  if (step !== undefined) return step(order, chunk, phase);
  return isCritical(chunk.type) && !KNOWN_CRITICAL.has(chunk.type) ? null : { ...order, phase };
}

type Canvas = { readonly width: number; readonly height: number };
type FrameControl = Canvas & {
  readonly x: number;
  readonly y: number;
  readonly delay: number;
  readonly dispose: number;
  readonly blend: number;
};
type ApngFrame = FrameControl & { readonly data: Buffer };
type Apng = Canvas & { readonly header: Buffer; readonly colour: readonly PngChunk[]; readonly frames: readonly ApngFrame[]; readonly loop: number };

const delayMs = (numerator: number, denominator: number): number => Math.round((numerator * 1000) / (denominator === 0 ? 100 : denominator));

/** Le `fcTL` d'une image : dans la toile, et la toile entière pour l'image que portent les `IDAT`. */
function frameControl(chunk: PngChunk, canvas: Canvas, fromImage: boolean): FrameControl {
  const d = chunk.data;
  const control = {
    width: d.readUInt32BE(4),
    height: d.readUInt32BE(8),
    x: d.readUInt32BE(12),
    y: d.readUInt32BE(16),
    delay: played(delayMs(d.readUInt16BE(20), d.readUInt16BE(22))),
    dispose: d.readUInt8(24),
    blend: d.readUInt8(25),
  };
  const inside = control.width > 0 && control.height > 0 && control.x + control.width <= canvas.width && control.y + control.height <= canvas.height;
  const whole = !fromImage || (control.x === 0 && control.y === 0 && control.width === canvas.width && control.height === canvas.height);
  if (!inside || !whole || control.dispose > DISPOSE_PREVIOUS || control.blend > 1) throw unconvertible('not-an-image');
  return control;
}

/** Chaque image : son `fcTL`, puis les données des `IDAT` ou des `fdAT` qui le suivent jusqu'au prochain. */
function framesOf(chunks: readonly PngChunk[], canvas: Canvas): readonly ApngFrame[] {
  const starts = chunks.flatMap((chunk, index) => (chunk.type === 'fcTL' ? [{ control: chunk, index }] : []));
  const firstImage = chunks.findIndex((chunk) => chunk.type === 'IDAT');
  return starts.map(({ control, index }, k) => {
    const fromImage = index < firstImage;
    const span = chunks.slice(index + 1, starts[k + 1]?.index ?? chunks.length);
    const data = fromImage
      ? span.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data)
      : span.filter((chunk) => chunk.type === 'fdAT').map((chunk) => chunk.data.subarray(4));
    if (data.length === 0) throw unconvertible('not-an-image');
    return { ...frameControl(control, canvas, fromImage), data: Buffer.concat(data) };
  });
}

/** Un APNG lu strictement : son en-tête, ses blocs dans l'ordre que la spécification impose, autant d'images qu'il en annonce. */
function apngOf(source: Buffer): Apng {
  const [header, ...rest] = pngChunks(source);
  if (header?.type !== 'IHDR' || header.data.length !== 13) throw unconvertible('not-an-image');
  const order = rest.reduce<Order | null>(ordered, START);
  const control = rest.find((chunk) => chunk.type === 'acTL');
  if (order === null || order.phase === 'header' || control === undefined) throw unconvertible('not-an-image');
  const canvas = { width: header.data.readUInt32BE(0), height: header.data.readUInt32BE(4) };
  const declared = control.data.readUInt32BE(0);
  checkWork(declared, canvas.width * canvas.height * declared);
  const frames = framesOf(rest, canvas);
  if (frames.length === 0 || frames.length !== declared) throw unconvertible('not-an-image');
  const firstImage = rest.findIndex((chunk) => chunk.type === 'IDAT');
  const colour = rest.slice(0, firstImage).filter((chunk) => COLOUR_CHUNKS.has(chunk.type));
  return { ...canvas, header: header.data, colour, frames, loop: control.data.readUInt32BE(4) };
}

const pngChunk = (type: string, data: Buffer): Buffer => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(data, crc32(head.subarray(4))), 0);
  return Buffer.concat([head, data, sum]);
};

/** Une image de l'animation, écrite en PNG fixe à sa taille avec les couleurs de l'animation, puis décodée par sharp. */
async function framePixels(apng: Apng, frame: ApngFrame): Promise<Buffer> {
  const header = Buffer.from(apng.header);
  header.writeUInt32BE(frame.width, 0);
  header.writeUInt32BE(frame.height, 4);
  const colour = apng.colour.map((chunk) => pngChunk(chunk.type, chunk.data));
  const png = Buffer.concat([PNG_SIGNATURE, pngChunk('IHDR', header), ...colour, pngChunk('IDAT', frame.data), pngChunk('IEND', Buffer.alloc(0))]);
  const decoded = sharp(png, { limitInputPixels: STICKER_MAX_INPUT_PIXELS }).toColourspace('srgb').ensureAlpha();
  const { data, info } = await decoded.raw().toBuffer({ resolveWithObject: true });
  if (info.width !== frame.width || info.height !== frame.height || info.channels !== 4) throw unconvertible('not-an-image');
  return data;
}

const rawCanvas = (canvas: Canvas) => ({ raw: { width: canvas.width, height: canvas.height, channels: 4 as const } });

/**
 * Le rectangle d'une image, opaque, qui EFFACE la toile sous lui (`dest-out`) sans toucher à rien autour :
 * les modes `source` et `clear` de sharp effacent aussi tout ce que le rectangle ne couvre pas.
 */
const erased = (frame: FrameControl): OverlayOptions => ({
  input: { create: { width: frame.width, height: frame.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } },
  left: frame.x,
  top: frame.y,
  blend: 'dest-out',
});

/** L'image posée sur la toile : par-dessus, ou à la place de ce qu'elle couvre. */
async function drawn(apng: Apng, canvas: Buffer, frame: ApngFrame, pixels: Buffer): Promise<Buffer> {
  const picture: OverlayOptions = { input: pixels, raw: { width: frame.width, height: frame.height, channels: 4 }, left: frame.x, top: frame.y, blend: 'over' };
  const layers = frame.blend === BLEND_SOURCE ? [erased(frame), picture] : [picture];
  return sharp(canvas, rawCanvas(apng)).composite(layers).raw().toBuffer();
}

/** La toile que l'image laisse à la suivante : telle quelle, effacée sous elle, ou rendue à ce qu'elle était. La première ne rend rien. */
async function disposed(apng: Apng, frame: ApngFrame, before: Buffer, after: Buffer, first: boolean): Promise<Buffer> {
  if (frame.dispose === DISPOSE_PREVIOUS && !first) return before;
  if (frame.dispose === DISPOSE_NONE) return after;
  return sharp(after, rawCanvas(apng)).composite([erased(frame)]).raw().toBuffer();
}

type Fitted = { readonly data: Buffer; readonly width: number; readonly height: number };

async function fitted(apng: Apng, canvas: Buffer): Promise<Fitted> {
  if (Math.max(apng.width, apng.height) <= STICKER_WEBP_BOUNDS.maxSide) return { data: canvas, width: apng.width, height: apng.height };
  const { data, info } = await sharp(canvas, rawCanvas(apng)).resize(FIT_BOX).raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

type Composition = { readonly canvas: Buffer; readonly pictures: readonly Fitted[] };

/** Un APNG composé image par image sur sa toile, chaque image ramenée dans la toile de 512. */
async function apngStrip(source: Buffer): Promise<Strip> {
  const apng = apngOf(source);
  const delays = timed(apng.frames.map((frame) => frame.delay));
  const start: Composition = { canvas: Buffer.alloc(apng.width * apng.height * 4), pictures: [] };
  const composed = await apng.frames.reduce<Promise<Composition>>(async (previous, frame, index) => {
    const { canvas, pictures } = await previous;
    const after = await drawn(apng, canvas, frame, await framePixels(apng, frame));
    const picture = await fitted(apng, after);
    return { canvas: await disposed(apng, frame, canvas, after, index === 0), pictures: [...pictures, picture] };
  }, Promise.resolve(start));
  const [first] = composed.pictures;
  if (first === undefined) throw unconvertible('not-an-image');
  const size = { width: first.width, frameHeight: first.height, frames: composed.pictures.length, channels: 4 };
  return stripOf(Buffer.concat(composed.pictures.map((picture) => picture.data)), size, { delays, loop: apng.loop });
}

// ── HEIC : `heif-convert` décode, la porte borne ce qu'il décodera ──────

type Box = { readonly type: string; readonly start: number; readonly end: number };

const HEIF_CONVERT_TIMEOUT_MS = 20_000;
/**
 * Chaque image tient dans ce que la porte décode ; toutes ensemble, le double : une grille se décode deux
 * fois, ses tuiles puis elle-même, et une transparence est une seconde image de la même taille.
 */
const HEIF_MAX_TOTAL_PIXELS = 2 * STICKER_MAX_INPUT_PIXELS;
const MAX_HEIF_BOXES = 1024;
const HEIF_OUTPUT = /^image(?:-\d{1,5})?\.png$/;

/** La taille d'une boîte : sur 32 bits, sur 64 (`1`), ou jusqu'à la fin de son parent (`0`). */
function boxSpan(bytes: Buffer, at: number, to: number): { readonly header: number; readonly length: number } {
  const size = bytes.readUInt32BE(at);
  if (size === 0) return { header: 8, length: to - at };
  if (size !== 1) return { header: 8, length: size };
  if (to - at < 16) throw unconvertible('not-an-image');
  return { header: 16, length: Number(bytes.readBigUInt64BE(at + 8)) };
}

/** Les boîtes qui remplissent exactement `[from, to)`, sans en lire plus que le plafond. */
function boxesIn(bytes: Buffer, from: number, to: number): readonly Box[] {
  const boxes: Box[] = [];
  for (let at = from; at < to; ) {
    if (to - at < 8 || boxes.length >= MAX_HEIF_BOXES) throw unconvertible('not-an-image');
    const { header, length } = boxSpan(bytes, at, to);
    if (length < header || at + length > to) throw unconvertible('not-an-image');
    boxes.push({ type: bytes.toString('latin1', at + 4, at + 8), start: at + header, end: at + length });
    at += length;
  }
  return boxes;
}

const childrenOf = (bytes: Buffer, parent: Box | undefined, skip = 0): readonly Box[] =>
  parent === undefined || parent.end - parent.start < skip ? [] : boxesIn(bytes, parent.start + skip, parent.end);

/** Les propriétés de chaque image d'une boîte `ipma` (version 0 ou 1, index sur 7 ou 15 bits), par leur rang dans `ipco`. */
function associations(bytes: Buffer, ipma: Box): readonly (readonly number[])[] {
  if (ipma.end - ipma.start < 8) throw unconvertible('not-an-image');
  const idBytes = bytes.readUInt8(ipma.start) < 1 ? 2 : 4;
  const wide = bytes.readUInt8(ipma.start + 3) % 2 === 1;
  const count = bytes.readUInt32BE(ipma.start + 4);
  if (count > MAX_HEIF_BOXES) throw unconvertible('too-complex', { found: count, limit: MAX_HEIF_BOXES });
  const items: (readonly number[])[] = [];
  for (let at = ipma.start + 8, item = 0; item < count; item += 1) {
    const first = at + idBytes + 1;
    if (first > ipma.end) throw unconvertible('not-an-image');
    const associated = bytes.readUInt8(first - 1);
    const end = first + associated * (wide ? 2 : 1);
    if (end > ipma.end) throw unconvertible('not-an-image');
    items.push(Array.from({ length: associated }, (_, k) => (wide ? bytes.readUInt16BE(first + k * 2) & 0x7fff : bytes.readUInt8(first + k) & 0x7f)));
    at = end;
  }
  return items;
}

type HeifPixels = { readonly largest: number; readonly total: number };

/**
 * Les pixels que `heif-convert` décoderait : chaque image, tuile ou vignette compte la taille que sa
 * propriété `ispe` déclare. Une séquence (`moov`) n'est pas une image fixe, et la porte ne l'anime pas.
 */
function heifItemPixels(source: Buffer): HeifPixels {
  const top = boxesIn(source, 0, source.length);
  if (top.some((box) => box.type === 'moov')) throw unconvertible('unsupported', { found: 'heic-sequence' });
  const iprp = childrenOf(source, top.find((box) => box.type === 'meta'), 4).find((box) => box.type === 'iprp');
  const properties = childrenOf(source, iprp);
  const ipco = properties.find((box) => box.type === 'ipco');
  const areas = childrenOf(source, ipco).map((box) =>
    box.type === 'ispe' && box.end - box.start >= 12 ? source.readUInt32BE(box.start + 4) * source.readUInt32BE(box.start + 8) : 0
  );
  const items = properties.filter((box) => box.type === 'ipma').flatMap((ipma) => associations(source, ipma));
  const sizes = items.map((indices) => indices.reduce((most, index) => Math.max(most, areas[index - 1] ?? 0), 0));
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total === 0) throw unconvertible('not-an-image');
  return { largest: Math.max(...sizes), total };
}

const heifFailure = (signal: NodeJS.Signals | null): Unconvertible =>
  signal === null ? unconvertible('not-an-image') : unconvertible('too-complex', { found: 'timeout' });

function heifConvert(input: string, output: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('heif-convert', [input, output], { stdio: 'ignore', timeout: HEIF_CONVERT_TIMEOUT_MS });
    child.once('error', (error) => reject(new StickerImageConverterUnavailableError(error)));
    child.once('close', (code, signal) => (code === 0 ? resolve() : reject(heifFailure(signal))));
  });
}

/**
 * `heif-convert` écrit une image par image de premier rang. Une seule : c'est elle. Plusieurs (une rafale, une
 * paire de prises de vue) : la porte ne sait pas encore laquelle est l'image principale, celle que tout
 * lecteur montre, et ne publie pas une image que personne n'a vue.
 */
async function onlyImage(dir: string): Promise<Buffer> {
  const names = (await readdir(dir)).filter((name) => HEIF_OUTPUT.test(name));
  if (names.length > 1) throw unconvertible('unsupported', { found: 'heic-collection' });
  const [name] = names;
  if (name === undefined) throw unconvertible('not-an-image');
  return readFile(join(dir, name));
}

async function heifDecoded(source: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'sticker-heif-'));
  try {
    const input = join(dir, 'source.heic');
    await writeFile(input, source);
    await heifConvert(input, join(dir, 'image.png'));
    return await onlyImage(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Un HEIC : borné sur ce qu'il déclare, décodé par `heif-convert`, puis lu comme un PNG déjà orienté. */
async function heifStrip(source: Buffer): Promise<Strip> {
  const { largest, total } = heifItemPixels(source);
  if (largest > STICKER_MAX_INPUT_PIXELS) throw unconvertible('too-complex', { found: largest, limit: STICKER_MAX_INPUT_PIXELS });
  if (total > HEIF_MAX_TOTAL_PIXELS) throw unconvertible('too-complex', { found: total, limit: HEIF_MAX_TOTAL_PIXELS });
  return sharpStrip(await heifDecoded(source), { animated: false, orient: false });
}

// ── L'encodage : le WebP le plus fidèle qui tient sous son plafond ──────

type Encoding = { readonly lossless: true } | { readonly quality: number };

const LOWER_QUALITIES: readonly number[] = [80, 70, 60, 50, 40];

/**
 * Le temps qu'une conversion se donne, décodage compris, une fois son tour venu. Un encodeur qui le dépasse
 * est ARRÊTÉ (`sharp.timeout`), pas attendu : la file des conversions ne reste jamais prise plus longtemps.
 */
export const STICKER_CONVERSION_BUDGET_MS = 20_000;

const outOfTime = (): Unconvertible => unconvertible('too-complex', { found: 'timeout' });

/** sharp arrête un pipeline à son délai par une erreur qui commence par « timeout ». */
const stoppedBySharp = (error: unknown): boolean => error instanceof Error && error.message.startsWith('timeout');

async function webpOf(strip: Strip, encoding: Encoding, deadline: number): Promise<Buffer> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw outOfTime();
  const animated = strip.frames > 1;
  const pages = animated ? { pageHeight: strip.frameHeight } : {};
  const raw = { width: strip.width, height: strip.frameHeight * strip.frames, channels: 4 as const, ...pages };
  const timing = animated ? { delay: [...strip.delays], loop: strip.loop } : {};
  const encoder = sharp(strip.pixels, { raw }).webp({ ...encoding, ...timing }).timeout({ seconds: Math.ceil(remaining / 1000) });
  try {
    return await encoder.toBuffer();
  } catch (error) {
    throw stoppedBySharp(error) ? outOfTime() : error;
  }
}

/**
 * Le refus de POIDS du juge, le seul que baisser la qualité répare : son plafond est celui du fichier écrit,
 * fixe ou animé. Un autre refus ne se répare pas ici, et le portail le dit en relisant la sortie.
 */
const weightRefusal = (webp: Buffer): StickerWebpRefusal | null => {
  const verdict = judgeStickerWebp(webp);
  return verdict.ok === true ? null : (verdict.refusals.find((refusal) => refusal.reason === 'too-heavy') ?? null);
};

type Ladder = { readonly strip: Strip; readonly deadline: number };

async function descending(ladder: Ladder, qualities: readonly number[], last: StickerWebpRefusal): Promise<Buffer> {
  const [quality, ...lower] = qualities;
  if (quality === undefined) throw new Unconvertible({ ...last, reason: 'too-heavy' });
  const bytes = await webpOf(ladder.strip, { quality }, ladder.deadline);
  const refusal = weightRefusal(bytes);
  return refusal === null ? bytes : descending(ladder, lower, refusal);
}

/** Sans perte ou à 90, le plus léger des deux ; puis la qualité descend jusqu'à ce que le juge du format admette le fichier. */
async function lightest(ladder: Ladder): Promise<Buffer> {
  const lossless = await webpOf(ladder.strip, { lossless: true }, ladder.deadline);
  const fine = await webpOf(ladder.strip, { quality: 90 }, ladder.deadline);
  const best = lossless.length <= fine.length ? lossless : fine;
  const refusal = weightRefusal(best);
  return refusal === null ? best : descending(ladder, LOWER_QUALITIES, refusal);
}

const DECODERS: Readonly<Record<StickerImageKind, (source: Buffer) => Promise<Strip>>> = {
  png: (source) => sharpStrip(source, { animated: false, orient: true }),
  jpeg: (source) => sharpStrip(source, { animated: false, orient: true }),
  gif: (source) => animatedStrip(source, 'image/gif'),
  webp: (source) => animatedStrip(source, 'image/webp'),
  apng: apngStrip,
  heic: heifStrip,
};

/** Une conversion à la fois : décoder et encoder une animation tiennent jusqu'à des centaines de mégaoctets. */
const CONVERSIONS = new KeyedMutex();

async function converted(kind: StickerImageKind, source: Buffer, budgetMs: number): Promise<StickerWebpConversion> {
  const deadline = Date.now() + budgetMs;
  try {
    return { ok: true, bytes: await lightest({ strip: await DECODERS[kind](source), deadline }) };
  } catch (error) {
    if (error instanceof StickerImageConverterUnavailableError) throw error;
    return { ok: false, refusals: [error instanceof Unconvertible ? error.refusal : { reason: 'not-an-image' }] };
  }
}

export type StickerWebpConversionOptions = {
  /** Le temps que la conversion se donne une fois son tour venu ; `STICKER_CONVERSION_BUDGET_MS` par défaut. */
  readonly budgetMs?: number;
};

/**
 * L'image d'un pack, réencodée en WebP de 512 au plus, sous son plafond de poids, sans métadonnée ; ou la
 * raison de la refuser. Le poids et la forme de la source se jugent sans attendre ; la conversion attend
 * son tour, puis se borne à son temps. Le juge du format reste celui du portail, qui relit la sortie.
 * Lève `StickerImageConverterUnavailableError` quand `heif-convert` manque à la machine.
 */
export async function convertToStickerWebp(source: Buffer, options: StickerWebpConversionOptions = {}): Promise<StickerWebpConversion> {
  const ceiling = STICKER_LIMITS.maxSourceBytes;
  if (source.length > ceiling) return { ok: false, refusals: [{ reason: 'too-heavy', found: source.length, limit: ceiling }] };
  const kind = stickerImageKind(source);
  if (kind === null) return { ok: false, refusals: [{ reason: 'not-an-image' }] };
  const budgetMs = options.budgetMs ?? STICKER_CONVERSION_BUDGET_MS;
  return CONVERSIONS.runExclusive('images', () => converted(kind, source, budgetMs));
}
