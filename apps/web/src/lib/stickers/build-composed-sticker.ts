import { STICKER_COMPOSITION_FPS, stickerCompositionPlan, stickerVideoFrameCount, type StickerVideoWindow } from '@meeshy/shared/utils/sticker-composition';

import { imageFromUrl, videoAt } from '@/lib/export/message-card-media-load';

import { paintStickerComposition, type ComposedReplyPaint, type StickerLayerSource } from './compose-sticker-paint';
import type { StickerBuildSubject } from './sticker-build-subject';
import { encodeStickerGif, type StickerRgbaFrame } from './sticker-gif';

/**
 * **LE STICKER CONSTRUIT, FABRIQUÉ SUR L'APPAREIL** (#22985) — rien ne part au
 * serveur pour le composer : les médias sont relus en blob (un canvas souillé
 * par une origine tierce ne se lirait plus), peints selon la loi partagée,
 * puis encodés en GIF transparent (#22983). Une vidéo donne une image tous les
 * dixièmes de seconde de la fenêtre choisie (#22984) ; le reste, une image.
 * `null` si un média ne se lit pas ou si le navigateur refuse le canvas.
 */

export type BuildStickerDeps = {
  readonly doc: Document;
  readonly fetchBlob: (url: string) => Promise<Blob>;
  readonly createObjectURL: (blob: Blob) => string;
  readonly revokeObjectURL: (url: string) => void;
  readonly pause?: () => Promise<void>;
  readonly timeoutMs?: number;
};

export const browserBuildStickerDeps = (): BuildStickerDeps => ({
  doc: document,
  fetchBlob: async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.blob();
  },
  createObjectURL: (blob) => URL.createObjectURL(blob),
  revokeObjectURL: (url) => URL.revokeObjectURL(url),
});

const FALLBACK_SIDE = 512;

const imageSource = (image: HTMLImageElement): StickerLayerSource => ({
  image,
  width: image.naturalWidth > 0 ? image.naturalWidth : FALLBACK_SIDE,
  height: image.naturalHeight > 0 ? image.naturalHeight : FALLBACK_SIDE,
});

const seekTo = (video: HTMLVideoElement, seconds: number): Promise<void> =>
  new Promise<void>((resolve) => {
    const done = () => resolve();
    video.addEventListener('seeked', done, { once: true });
    setTimeout(done, 1500);
    video.currentTime = seconds;
  });

export async function buildComposedSticker(input: {
  readonly subject: StickerBuildSubject;
  readonly window: StickerVideoWindow | null;
  readonly deps?: BuildStickerDeps;
}): Promise<File | null> {
  const deps = input.deps ?? browserBuildStickerDeps();
  const timeoutMs = deps.timeoutMs ?? 8000;
  const urls: string[] = [];
  const local = async (url: string): Promise<string | null> => {
    const blob = await deps.fetchBlob(url).catch(() => null);
    if (blob === null) return null;
    const objectUrl = deps.createObjectURL(blob);
    urls.push(objectUrl);
    return objectUrl;
  };
  const picture = async (url: string): Promise<StickerLayerSource | null> => {
    const objectUrl = await local(url);
    const image = objectUrl === null ? null : await imageFromUrl(objectUrl, deps.doc, timeoutMs);
    return image !== null && 'naturalWidth' in image ? imageSource(image) : null;
  };
  try {
    const { subject } = input;
    const plan = stickerCompositionPlan(subject.reply.kind);
    const canvas = deps.doc.createElement('canvas');
    canvas.width = plan.side;
    canvas.height = plan.side;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx === null) return null;
    const origin = await picture(subject.origin.url);
    if (origin === null) return null;
    const delayMs = 1000 / STICKER_COMPOSITION_FPS;
    const capture = (reply: ComposedReplyPaint): StickerRgbaFrame => {
      paintStickerComposition(ctx, { plan, origin, reply });
      return { rgba: ctx.getImageData(0, 0, plan.side, plan.side).data, delayMs };
    };
    const reply = subject.reply;
    const frames = await (async (): Promise<readonly StickerRgbaFrame[] | null> => {
      if (reply.kind === 'text' || reply.kind === 'emoji') return [capture(reply)];
      if (reply.kind === 'sticker' || reply.kind === 'image') {
        const source = await picture(reply.url);
        return source === null ? null : [capture({ kind: reply.kind, source })];
      }
      const window = input.window ?? { start: 0, end: 0 };
      const objectUrl = await local(reply.url);
      const video = objectUrl === null ? null : await videoAt(objectUrl, deps.doc, window.start, timeoutMs);
      if (video === null) return null;
      const source: StickerLayerSource = { image: video, width: video.videoWidth, height: video.videoHeight };
      const count = Math.max(1, stickerVideoFrameCount(window));
      const captured: StickerRgbaFrame[] = [];
      for (let i = 0; i < count; i += 1) {
        await seekTo(video, (Math.round(window.start * 1000) + (i * 1000) / STICKER_COMPOSITION_FPS) / 1000);
        captured.push(capture({ kind: 'video', source }));
        await deps.pause?.();
      }
      return captured;
    })();
    if (frames === null) return null;
    const gif = await encodeStickerGif(frames, plan.side, deps.pause === undefined ? {} : { pause: deps.pause });
    return gif === null ? null : new File([gif.bytes], 'sticker-construit.gif', { type: 'image/gif' });
  } finally {
    urls.forEach((url) => deps.revokeObjectURL(url));
  }
}
