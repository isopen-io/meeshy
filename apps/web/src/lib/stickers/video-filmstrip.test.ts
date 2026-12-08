import { describe, expect, test } from 'bun:test';

import { captureFilmstrip, filmstripTimes } from './video-filmstrip';

/** La pellicule sous la fenêtre (#22984) : des vignettes réparties sur toute la vidéo, et rien plutôt qu'une exception quand le navigateur refuse. */

class FakeVideo extends EventTarget {
  muted = false;
  playsInline = false;
  preload = '';
  src = '';
  videoWidth = 160;
  videoHeight = 90;
  seeks: number[] = [];
  load(): void {
    queueMicrotask(() => this.dispatchEvent(new Event('loadeddata')));
  }
  set currentTime(seconds: number) {
    this.seeks.push(seconds);
    queueMicrotask(() => this.dispatchEvent(new Event('seeked')));
  }
}

const documentWith = (context: unknown) => {
  const video = new FakeVideo();
  const canvas = { width: 0, height: 0, getContext: () => context, toDataURL: () => 'data:image/jpeg;base64,AA' };
  const doc = { createElement: (tag: string) => (tag === 'video' ? video : canvas) } as unknown as Document;
  return { doc, video, canvas };
};

describe('la pellicule de la vidéo', () => {
  test('les vignettes se lisent au milieu de parts égales de la vidéo', () => {
    expect(filmstripTimes({ mediaDuration: 8, count: 4 })).toEqual([1, 3, 5, 7]);
    expect(filmstripTimes({ mediaDuration: 0, count: 4 })).toEqual([]);
  });

  test('chaque vignette est une image de la vidéo, à la hauteur demandée', async () => {
    const { doc, video, canvas } = documentWith({ drawImage: () => undefined });
    const frames = await captureFilmstrip({ url: 'blob:v', mediaDuration: 8, count: 4, height: 45, doc });
    expect(frames).toHaveLength(4);
    expect(video.seeks.slice(-4)).toEqual([1, 3, 5, 7]);
    expect({ width: canvas.width, height: canvas.height }).toEqual({ width: 80, height: 45 });
  });

  test('un canvas refusé ne donne aucune vignette', async () => {
    const { doc } = documentWith(null);
    expect(await captureFilmstrip({ url: 'blob:v', mediaDuration: 8, count: 4, height: 45, doc })).toEqual([]);
  });
});
