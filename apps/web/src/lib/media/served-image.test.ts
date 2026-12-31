import { describe, expect, test } from 'bun:test';

import { swapPreviewForServed } from './served-image';

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('l’aperçu cède la place à l’image servie une fois celle-ci décodée', () => {
  test('tant que l’image servie n’est pas décodée, l’aperçu reste et son blob vit', async () => {
    const decoding = deferred();
    const events: string[] = [];
    const swapped = swapPreviewForServed({
      src: '/media/a.jpg',
      preview: 'blob:a',
      signal: new AbortController().signal,
      apply: () => events.push('servie'),
      decode: () => decoding.promise,
      revoke: (url) => events.push(`révoqué ${url}`),
    });
    await flush();
    expect(events).toEqual([]);
    decoding.resolve();
    expect(await swapped).toBe(true);
    expect(events).toEqual(['servie', 'révoqué blob:a']);
  });

  test('un décodage en échec pose quand même l’image servie', async () => {
    const events: string[] = [];
    await swapPreviewForServed({
      src: '/media/a.jpg',
      preview: 'blob:a',
      signal: new AbortController().signal,
      apply: () => events.push('servie'),
      decode: () => Promise.reject(new Error('illisible')),
      revoke: (url) => events.push(`révoqué ${url}`),
    });
    expect(events).toEqual(['servie', 'révoqué blob:a']);
  });

  test('un envoi annulé pendant le décodage ne pose rien et libère le blob', async () => {
    const decoding = deferred();
    const controller = new AbortController();
    const events: string[] = [];
    const swapped = swapPreviewForServed({
      src: '/media/a.jpg',
      preview: 'blob:a',
      signal: controller.signal,
      apply: () => events.push('servie'),
      decode: () => decoding.promise,
      revoke: (url) => events.push(`révoqué ${url}`),
    });
    controller.abort();
    decoding.resolve();
    expect(await swapped).toBe(false);
    expect(events).toEqual(['révoqué blob:a']);
  });

  test('annuler n’attend pas une image servie qui tarde', async () => {
    const controller = new AbortController();
    const swapped = swapPreviewForServed({ src: '/media/a.jpg', signal: controller.signal, apply: () => undefined, decode: () => new Promise(() => undefined) });
    controller.abort();
    expect(await Promise.race([swapped, new Promise((resolve) => setTimeout(() => resolve('attend encore'), 50))])).toBe(false);
  });

  test('une image servie qui n’arrive jamais ne retient pas l’aperçu', async () => {
    const events: string[] = [];
    await swapPreviewForServed({
      src: '/media/a.jpg',
      apply: () => events.push('servie'),
      decode: () => new Promise(() => undefined),
      patienceMs: 5,
    });
    expect(events).toEqual(['servie']);
  });
});
