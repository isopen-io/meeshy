import { describe, expect, test } from 'bun:test';

import { encodeGif, quantize } from './gif-encoder';
import { encodeGifViaWorker, type GifEncoderWorker } from './gif-encoder-client';
import { createGifEncoderHost } from './gif-encoder-worker';

/**
 * LE GIF HORS DU FIL PRINCIPAL (#8706) — le Worker fait `quantize` + LZW +
 * assemblage ; le fil principal ne peint et ne lit que les pixels. Protocole,
 * image par image : `{ kind: 'begin', width, height }`, puis `{ kind:
 * 'frame', index, rgba, delayMs }` (RVBA transféré), puis `{ kind: 'finish' }`
 * ; réponses : `{ kind: 'progress', index }` par accusé, `{ kind: 'done',
 * bytes }` à la fin. `encodeGifViaWorker` envoie une image à la fois,
 * `onProgress` par accusé, `terminate()` sur annulation, et retombe sur
 * l'encodeur local — aux mêmes octets — quand le Worker est absent ou en
 * erreur. Les témoins passent par des portes simulées : aucun Worker réel
 * n'est lancé ici.
 */

type Reply = { readonly kind: string; readonly index?: number; readonly bytes?: Uint8Array<ArrayBuffer> };

const WIDTH = 4;
const HEIGHT = 3;

const frameAt = (seed: number): { readonly rgba: Uint8Array; readonly delayMs: number } => ({
  rgba: Uint8Array.from({ length: WIDTH * HEIGHT * 4 }, (_, i) => ((i * 31 + seed * 17 + 40) % 256)),
  delayMs: 100,
});

const framesOf = (count: number) => Array.from({ length: count }, (_, i) => frameAt(i + 1));

const expectedBytes = async (frames: readonly { readonly rgba: Uint8Array; readonly delayMs: number }[]) =>
  encodeGif(
    WIDTH,
    HEIGHT,
    frames.map((frame) => ({ indices: quantize(frame.rgba, WIDTH, HEIGHT), delayMs: frame.delayMs })),
    { pause: () => Promise.resolve() },
  );

const sameBytes = (actual: Uint8Array | null | undefined, expected: Uint8Array) => {
  expect(actual).not.toBeNull();
  expect([...(actual ?? new Uint8Array())]).toEqual([...expected]);
};

describe("l'hôte du Worker GIF", () => {
  test('les octets sont ceux d’encodeGif pour les mêmes images, et chaque image est accusée avant la suivante', async () => {
    const frames = framesOf(2);
    const replies: Reply[] = [];
    const host = createGifEncoderHost({ post: (reply) => void replies.push(reply as Reply) });
    await host.receive({ kind: 'begin', width: WIDTH, height: HEIGHT });
    await host.receive({ kind: 'frame', index: 0, rgba: frames[0]?.rgba, delayMs: 100 });
    /* L'accusé de la première image arrive AVANT qu'on envoie la seconde : pas de lot gardé. */
    expect(replies).toEqual([{ kind: 'progress', index: 0 }]);
    await host.receive({ kind: 'frame', index: 1, rgba: frames[1]?.rgba, delayMs: 100 });
    expect(replies).toEqual([
      { kind: 'progress', index: 0 },
      { kind: 'progress', index: 1 },
    ]);
    expect(replies.some((reply) => reply.kind === 'done')).toBe(false);
    await host.receive({ kind: 'finish' });
    expect(replies.at(-1)?.kind).toBe('done');
    sameBytes(replies.at(-1)?.bytes, await expectedBytes(frames));
  });
});

const hostBackedPort = () => {
  let handler: (reply: Reply) => void = () => undefined;
  let terminated = 0;
  const host = createGifEncoderHost({ post: (reply) => handler(reply as Reply) });
  const port: GifEncoderWorker = {
    post: (message) => void host.receive(message),
    listen: (next) => void (handler = next as (reply: Reply) => void),
    terminate: () => {
      terminated += 1;
    },
  };
  return { port, terminated: () => terminated };
};

describe('le client du Worker GIF', () => {
  test('via le Worker, les octets sont ceux d’encodeGif et la progression croît jusqu’à 1', async () => {
    const frames = framesOf(3);
    const progress: number[] = [];
    const bytes = await encodeGifViaWorker(WIDTH, HEIGHT, frames, {
      total: frames.length,
      createWorker: () => hostBackedPort().port,
      onProgress: (value) => progress.push(value),
    });
    sameBytes(bytes, await expectedBytes(frames));
    expect(progress).toEqual([1 / 3, 2 / 3, 1]);
  });

  test('les images arrivent une à une, même depuis un générateur asynchrone', async () => {
    async function* generated() {
      for (const frame of framesOf(2)) {
        await Promise.resolve();
        yield frame;
      }
    }
    const progress: number[] = [];
    const bytes = await encodeGifViaWorker(WIDTH, HEIGHT, generated(), {
      total: 2,
      createWorker: () => hostBackedPort().port,
      onProgress: (value) => progress.push(value),
    });
    sameBytes(bytes, await expectedBytes(framesOf(2)));
    expect(progress).toEqual([0.5, 1]);
  });

  test('sans Worker, le repli local donne les mêmes octets et la même progression', async () => {
    const frames = framesOf(3);
    const progress: number[] = [];
    const bytes = await encodeGifViaWorker(WIDTH, HEIGHT, frames, {
      total: frames.length,
      createWorker: null,
      onProgress: (value) => progress.push(value),
    });
    sameBytes(bytes, await expectedBytes(frames));
    expect(progress).toEqual([1 / 3, 2 / 3, 1]);
  });

  test('un Worker impossible à créer retombe sur le local, aux mêmes octets', async () => {
    const frames = framesOf(2);
    const bytes = await encodeGifViaWorker(WIDTH, HEIGHT, frames, {
      total: frames.length,
      createWorker: () => {
        throw new Error('SecurityError');
      },
    });
    sameBytes(bytes, await expectedBytes(frames));
  });

  test('un Worker qui refuse la première demande retombe sur le local, aux mêmes octets', async () => {
    const frames = framesOf(2);
    const refusing: GifEncoderWorker = {
      post: () => {
        throw new Error('DataCloneError');
      },
      listen: () => undefined,
      terminate: () => undefined,
    };
    const bytes = await encodeGifViaWorker(WIDTH, HEIGHT, frames, { total: frames.length, createWorker: () => refusing });
    sameBytes(bytes, await expectedBytes(frames));
  });

  test('annulé en route : terminate() appelé, plus aucun envoi, null livré', async () => {
    const controller = new AbortController();
    let handler: (reply: Reply) => void = () => undefined;
    const posts: string[] = [];
    let terminated = 0;
    const hanging: GifEncoderWorker = {
      post: (message) => {
        posts.push((message as { readonly kind: string }).kind);
        /* Le Worker ne répond pas : l'annulation doit le couper quand même. */
        queueMicrotask(() => controller.abort());
      },
      listen: (next) => void (handler = next as (reply: Reply) => void),
      terminate: () => {
        terminated += 1;
      },
    };
    const bytes = await encodeGifViaWorker(WIDTH, HEIGHT, framesOf(3), { total: 3, createWorker: () => hanging, signal: controller.signal });
    expect(bytes).toBeNull();
    expect(terminated).toBe(1);
    expect(posts[0]).toBe('begin');
    expect(posts).not.toContain('finish');
    expect(posts.length).toBeLessThanOrEqual(2);
  });
});
