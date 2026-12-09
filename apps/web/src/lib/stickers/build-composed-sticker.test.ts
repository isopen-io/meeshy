import { describe, expect, test } from 'bun:test';

import { buildComposedSticker, type BuildStickerDeps } from './build-composed-sticker';
import type { StickerBuildSubject } from './sticker-build-subject';

/** Le sticker construit est fabriqué sur l'appareil (#22985) : un GIF transparent, une image par dixième de seconde de la fenêtre d'une vidéo. */

class FakeImage extends EventTarget {
  decoding = '';
  naturalWidth = 64;
  naturalHeight = 64;
  set src(_: string) {
    queueMicrotask(() => this.dispatchEvent(new Event('load')));
  }
}

class FakeVideo extends EventTarget {
  muted = false;
  playsInline = false;
  preload = '';
  src = '';
  videoWidth = 64;
  videoHeight = 36;
  seeks: number[] = [];
  load(): void {
    queueMicrotask(() => this.dispatchEvent(new Event('loadeddata')));
  }
  set currentTime(seconds: number) {
    this.seeks.push(seconds);
    queueMicrotask(() => this.dispatchEvent(new Event('seeked')));
  }
}

const depsWith = (options: { readonly canvas?: boolean; readonly failing?: string } = {}) => {
  const videos: FakeVideo[] = [];
  const fetched: string[] = [];
  const revoked: string[] = [];
  const ctx = new Proxy({ getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), measureText: () => ({ width: 10 }) } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : () => undefined),
    set: () => true,
  });
  const canvas = { width: 0, height: 0, getContext: () => (options.canvas === false ? null : ctx) };
  const doc = {
    createElement: (tag: string) => {
      if (tag === 'video') {
        const video = new FakeVideo();
        videos.push(video);
        return video;
      }
      return tag === 'img' ? new FakeImage() : canvas;
    },
  } as unknown as Document;
  const deps: BuildStickerDeps = {
    doc,
    fetchBlob: async (url) => {
      fetched.push(url);
      if (url === options.failing) throw new Error('réseau');
      return new Blob(['x']);
    },
    createObjectURL: (blob) => `blob:${blob.size}-${fetched.length}`,
    revokeObjectURL: (url) => void revoked.push(url),
    timeoutMs: 200,
  };
  return { deps, videos, fetched, revoked };
};

const subject = (reply: StickerBuildSubject['reply']): StickerBuildSubject => ({ origin: { url: 'https://gate/s.png', sticker: { templateId: 'cat.animes.duo-calin-a' } }, reply });

describe('le sticker construit, fabriqué sur l’appareil', () => {
  test('un texte donne un GIF d’une image, et chaque URL locale est rendue', async () => {
    const { deps, revoked } = depsWith();
    const file = await buildComposedSticker({ subject: subject({ kind: 'text', text: 'trop bien' }), window: null, deps });
    expect(file?.type).toBe('image/gif');
    expect(file?.name).toBe('sticker-construit.gif');
    expect(revoked).toHaveLength(1);
  });

  test('une image et un sticker se relisent en blob avant d’être peints', async () => {
    for (const kind of ['image', 'sticker'] as const) {
      const { deps, fetched } = depsWith();
      const file = await buildComposedSticker({ subject: subject({ kind, url: 'https://gate/r.png' }), window: null, deps });
      expect(file).not.toBeNull();
      expect(fetched).toEqual(['https://gate/s.png', 'https://gate/r.png']);
    }
  });

  test('des emoji donnent un GIF', async () => {
    const { deps } = depsWith();
    expect(await buildComposedSticker({ subject: subject({ kind: 'emoji', text: '😂' }), window: null, deps })).not.toBeNull();
  });

  test('une vidéo est lue image par image, sur la fenêtre choisie', async () => {
    const { deps, videos } = depsWith();
    const file = await buildComposedSticker({ subject: subject({ kind: 'video', url: 'https://gate/v.mp4', durationSeconds: 8 }), window: { start: 2, end: 2.3 }, deps });
    expect(file).not.toBeNull();
    expect(videos[0]?.seeks).toEqual([2, 2, 2.1, 2.2]);
  });

  test('un média qui ne se lit pas, ou un canvas refusé, ne donne rien', async () => {
    expect(await buildComposedSticker({ subject: subject({ kind: 'image', url: 'https://gate/r.png' }), window: null, deps: depsWith({ failing: 'https://gate/r.png' }).deps })).toBeNull();
    expect(await buildComposedSticker({ subject: subject({ kind: 'text', text: 'x' }), window: null, deps: depsWith({ canvas: false }).deps })).toBeNull();
  });
});
