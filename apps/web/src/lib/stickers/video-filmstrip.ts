import { videoAt } from '@/lib/export/message-card-media-load';

/**
 * **LA PELLICULE SOUS LA FENÊTRE** (#22984) — quelques vignettes réparties sur
 * toute la vidéo, lues sur l'appareil, pour qu'on choisisse sa partie à l'œil.
 * Le navigateur qui refuse le canvas ou la vidéo rend une pellicule vide, que
 * la fenêtre sait dessiner.
 */

export function filmstripTimes(input: { readonly mediaDuration: number; readonly count: number }): readonly number[] {
  if (!(input.mediaDuration > 0) || input.count < 1) return [];
  const part = input.mediaDuration / input.count;
  return Array.from({ length: input.count }, (_, i) => Math.round((i + 0.5) * part * 1000) / 1000);
}

const seekTo = (video: HTMLVideoElement, seconds: number): Promise<void> =>
  new Promise<void>((resolve) => {
    const done = () => resolve();
    video.addEventListener('seeked', done, { once: true });
    setTimeout(done, 1500);
    video.currentTime = seconds;
  });

export async function captureFilmstrip(input: {
  readonly url: string;
  readonly mediaDuration: number;
  readonly count: number;
  readonly height: number;
  readonly doc?: Document;
}): Promise<readonly string[]> {
  const doc = input.doc ?? document;
  const times = filmstripTimes(input);
  if (times.length === 0) return [];
  const canvas = doc.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (ctx === null) return [];
  const video = await videoAt(input.url, doc, times[0] ?? 0);
  if (video === null || video.videoHeight <= 0) return [];
  canvas.height = input.height;
  canvas.width = Math.max(1, Math.round((video.videoWidth / video.videoHeight) * input.height));
  const frames: string[] = [];
  for (const seconds of times) {
    await seekTo(video, seconds);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    frames.push(canvas.toDataURL('image/jpeg', 0.6));
  }
  video.removeAttribute?.('src');
  return frames;
}
