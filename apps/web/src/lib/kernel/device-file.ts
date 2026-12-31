import { attachmentSrc } from '@/lib/api/media-url';
import type { KernelText } from '@/lib/i18n-kernel';
import { mediaImageCrossOrigin } from '@/lib/net/api-runtime-cache';

import type { Bytes } from './bytes';
import { kernelIncoming, type KernelIncoming } from './kernel-incoming';
import { shownKernelName } from './kernel-names';

/** Même côté que les apps : la vignette vit dans le manifeste, scellée avec le nom. */
const SIDE = 256;
const PORTRAIT_SIDE = 96;
const QUALITY = 0.7;
const READING_MS = 8_000;

type Facts = { readonly width?: number; readonly height?: number; readonly durationMs?: number; readonly thumbnail?: Bytes };

const drawn = async (source: CanvasImageSource, width: number, height: number, side = SIDE): Promise<Bytes | undefined> => {
  if (width === 0 || height === 0) return undefined;
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);
  const jpeg = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', QUALITY));
  canvas.width = 0;
  return jpeg === null ? undefined : new Uint8Array(await jpeg.arrayBuffer());
};

const imageFacts = async (file: Blob): Promise<Facts> => {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = bitmap;
    const thumbnail = await drawn(bitmap, width, height);
    return { width, height, ...(thumbnail === undefined ? {} : { thumbnail }) };
  } finally {
    bitmap.close();
  }
};

const heard = (media: HTMLMediaElement, event: string): Promise<void> =>
  new Promise((done, failed) => {
    media.addEventListener(event, () => done(), { once: true });
    media.addEventListener('error', () => failed(new Error('unreadable media')), { once: true });
  });

const mediaFacts = async (file: Blob, tag: 'video' | 'audio'): Promise<Facts> => {
  const url = URL.createObjectURL(file);
  const media = document.createElement(tag);
  try {
    media.muted = true;
    media.preload = 'auto';
    const ready = heard(media, tag === 'video' ? 'loadeddata' : 'loadedmetadata');
    media.src = url;
    await ready;
    const durationMs = Number.isFinite(media.duration) ? { durationMs: Math.round(media.duration * 1000) } : {};
    if (!(media instanceof HTMLVideoElement)) return durationMs;
    const thumbnail = await drawn(media, media.videoWidth, media.videoHeight);
    return { ...durationMs, width: media.videoWidth, height: media.videoHeight, ...(thumbnail === undefined ? {} : { thumbnail }) };
  } finally {
    media.removeAttribute('src');
    media.load();
    URL.revokeObjectURL(url);
  }
};

const decoded = (file: Blob): Promise<Facts> => {
  const family = file.type.split('/')[0];
  if (family === 'image') return imageFacts(file);
  return family === 'video' || family === 'audio' ? mediaFacts(file, family) : Promise.resolve({});
};

/** Un média que le navigateur ne décode pas, ou pas à temps, n'a ni vignette ni durée. */
async function factsOf(file: Blob): Promise<Facts> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Facts>((done) => {
    timer = setTimeout(() => done({}), READING_MS);
  });
  const facts = await Promise.race([decoded(file).catch((): Facts => ({})), late]);
  clearTimeout(timer);
  return facts;
}

export const thumbnailOf = async (file: Blob): Promise<Bytes | undefined> => (await factsOf(file)).thumbnail;

/**
 * Un visage que l'écran a déjà peint, en petit : jamais téléchargé pour la copie (`KernelKeptPreparer.portrait` d'iOS). Une
 * image connue du document se rend aussitôt ; toute autre s'abandonne dans le même tour, avant que sa requête parte.
 */
export async function portraitShown(address: string): Promise<Bytes | undefined> {
  const src = attachmentSrc(address);
  const image = new Image();
  image.crossOrigin = mediaImageCrossOrigin(src) ?? null;
  image.src = src;
  const { complete, naturalWidth, naturalHeight } = image;
  if (complete && naturalWidth > 0) return drawn(image, naturalWidth, naturalHeight, PORTRAIT_SIDE).catch(() => undefined);
  image.removeAttribute('src');
  return undefined;
}

const mimeTypeOf = (file: File): string => (file.type === '' ? 'application/octet-stream' : file.type);

/** Le nom sous lequel une personne le reconnaît, avant même de le lire. */
export const deviceFileName = (file: File, text: KernelText): string => shownKernelName({ name: file.name, mimeType: mimeTypeOf(file), addedAtMs: Date.now() }, text);

/** Un fichier de l'appareil, prêt à ranger, sous un nom qu'une personne reconnaît. */
export async function deviceFile(file: File, text: KernelText, origin?: string): Promise<KernelIncoming> {
  const mimeType = mimeTypeOf(file);
  const name = deviceFileName(file, text);
  const facts = await factsOf(file);
  return kernelIncoming({ source: file, name, mimeType, ...facts, ...(origin === undefined ? {} : { origin }) });
}
