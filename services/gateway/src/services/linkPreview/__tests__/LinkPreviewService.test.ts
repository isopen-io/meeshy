/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';
import sharp from 'sharp';

import type { CacheStore } from '../../CacheStore';
import { createLinkPreviewService, type LinkPreview } from '../LinkPreviewService';
import { createLinkPreviewCache, linkPreviewCacheKey, MAX_CACHED_BYTES_PER_WINDOW, PREVIEW_TTL_SECONDS, SILENT_TTL_SECONDS, type LinkPreviewCache } from '../linkPreviewCache';
import { encodePreviewImage, hasTooManyScans } from '../previewImage';
import { createPreviewSlots } from '../previewSlots';
import { createSafeFetch } from '../safeFetch';
import { fakeNetwork, htmlAnswer, type FakeAnswer } from './fakeNetwork';
import { manyScansJpeg } from './manyScansJpeg';

const PAGE = 'https://site.example.com/page';
const IMAGE = 'https://cdn.example.com/une.png';
const ACCOUNT = 'compte-1';

const noCache: LinkPreviewCache = { read: async () => undefined, write: async () => undefined };

const picture = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 0.5 } } });

const page = (extra = '') => htmlAnswer(`<head><title>Titre</title>${extra}</head>`);
const withImage = (url: string) => page(`<meta property="og:image" content="${url}">`);
const imageAnswer = (body: Buffer, type = 'image/png'): FakeAnswer => ({ headers: { 'content-type': type }, body });

const previewWith = (answers: Parameters<typeof fakeNetwork>[0]['answers'], options: { readonly cache?: LinkPreviewCache; readonly deadlineMs?: number } = {}) => {
  const network = fakeNetwork({ answers, dns: { 'interne.example.com': ['10.0.0.1'] } });
  const service = createLinkPreviewService({ cache: options.cache ?? noCache, safeFetch: createSafeFetch(network), deadlineMs: options.deadlineMs });
  return { network, service, read: (account = ACCOUNT, url = PAGE) => service.preview(account, new URL(url)) };
};

const onlyText = { title: 'Titre', description: null, siteName: null, image: null };

describe('LinkPreviewService', () => {
  it('rend les textes et une image ré-encodée en JPEG, réduite à 1200 px', async () => {
    const { read } = previewWith({ [PAGE]: withImage(IMAGE), [IMAGE]: imageAnswer(await picture(2400, 1200).png().toBuffer()) });
    const preview = await read();
    expect(preview).toMatchObject({ title: 'Titre', image: { width: 1200, height: 600 } });
    const meta = await sharp(Buffer.from(preview?.image?.data ?? '', 'base64')).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 1200, height: 600 });
    expect(meta.exif).toBeUndefined();
  });

  it('demande en https l’image qu’une page https annonce en http', async () => {
    const { read, network } = previewWith({ [PAGE]: withImage('http://cdn.example.com/une.png'), [IMAGE]: imageAnswer(await picture(10, 10).png().toBuffer()) });
    expect((await read())?.image).toMatchObject({ width: 10, height: 10 });
    expect(network.requests.map(({ url }) => url.protocol)).toEqual(['https:', 'https:']);
  });

  it('une image interne n’est jamais demandée, et les textes restent', async () => {
    for (const target of ['https://interne.example.com/x.png', 'http://169.254.169.254/', 'file:///etc/passwd', 'data:image/png;base64,AAAA']) {
      const { read, network } = previewWith({ [PAGE]: withImage(target) });
      expect(await read()).toEqual(onlyText);
      expect(network.requests).toHaveLength(1);
    }
  });

  it.each([
    ['illisible', imageAnswer(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]))],
    ['SVG annoncée', imageAnswer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'), 'image/svg+xml')],
    ['SVG déguisée en PNG', imageAnswer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'))],
    ['HTML à la place', htmlAnswer('<title>non</title>')],
    ['trop lourde', imageAnswer(Buffer.alloc(5 * 1024 * 1024 + 1, 0xff))],
  ])('une image %s laisse les textes sans image', async (_name, answer) => {
    expect(await previewWith({ [PAGE]: withImage(IMAGE), [IMAGE]: answer }).read()).toEqual(onlyText);
  });

  it('une image aux dimensions démesurées n’est pas décodée', async () => {
    const huge = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: '#000' } }).png().toBuffer();
    expect(await encodePreviewImage(huge, AbortSignal.timeout(5000))).toBeNull();
  });

  it('un JPEG de milliers de passes est refusé avant tout décodage ; un progressif ordinaire passe', async () => {
    const trap = manyScansJpeg();
    expect(trap.length).toBeLessThan(256 * 1024);
    const started = performance.now();
    expect(await encodePreviewImage(trap, AbortSignal.timeout(5000))).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
    const ordinary = await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#357', noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).jpeg({ progressive: true }).toBuffer();
    expect(hasTooManyScans(ordinary)).toBe(false);
    expect(await encodePreviewImage(ordinary, AbortSignal.timeout(5000))).toMatchObject({ width: 1200, height: 675 });
  });

  it('une page sans rien à dire, muette ou refusée rend null', async () => {
    expect(await previewWith({ [PAGE]: htmlAnswer('<head></head>') }).read()).toBeNull();
    expect(await previewWith({ [PAGE]: { status: 404 } }).read()).toBeNull();
    expect(await previewWith({ [PAGE]: { headers: { 'content-type': 'application/pdf' }, body: '%PDF' } }).read()).toBeNull();
    expect(await previewWith({}).read(ACCOUNT, 'http://127.0.0.1/')).toBeNull();
  });

  it('une page plus lourde que la borne se lit jusqu’à la borne', async () => {
    const heavy = `<head><title>Titre</title><script>${'x'.repeat(600 * 1024)}</script>`;
    expect(await previewWith({ [PAGE]: htmlAnswer(heavy) }).read()).toEqual(onlyText);
  });

  it('le délai couvre page ET image : passé lui, les textes déjà lus sont rendus', async () => {
    expect(await previewWith({ [PAGE]: 'hang' }, { deadlineMs: 60 }).read()).toBeNull();
    expect(await previewWith({ [PAGE]: withImage(IMAGE), [IMAGE]: 'hang' }, { deadlineMs: 60 }).read()).toEqual(onlyText);
  });

  it('deux lecteurs du même lien au même instant ne font qu’une requête', async () => {
    const { read, network } = previewWith({ [PAGE]: page() });
    expect(await Promise.all([read('a'), read('b')])).toEqual([onlyText, onlyText]);
    expect(network.requests).toHaveLength(1);
  });

  it('un compte n’occupe que deux places : ses autres demandes attendent, un autre compte passe', async () => {
    const { read, network } = previewWith({ [PAGE]: 'hang', [`${PAGE}/1`]: 'hang', [`${PAGE}/2`]: 'hang', [`${PAGE}/3`]: page(), [`${PAGE}/4`]: page() }, { deadlineMs: 150 });
    const slow = [PAGE, `${PAGE}/1`, `${PAGE}/2`, `${PAGE}/3`].map((url) => read('lent', url));
    expect(await read('autre', `${PAGE}/4`)).toEqual(onlyText);
    expect(network.requests.map(({ url }) => url.pathname)).not.toContain('/page/3');
    await Promise.all(slow);
  });
});

describe('createPreviewSlots', () => {
  it('rend la place après un échec, et refuse au-delà de l’attente permise', async () => {
    const slots = createPreviewSlots({ total: 1, perAccount: 1, maxWaiting: 1 });
    const signal = AbortSignal.timeout(1000);
    await expect(slots.run('a', signal, async () => { throw new Error('x'); })).rejects.toThrow('x');
    const order: string[] = [];
    const task = (name: string) => async () => { order.push(name); await new Promise((done) => setTimeout(done, 10)); return name; };
    const results = await Promise.all([slots.run('a', signal, task('1')), slots.run('b', signal, task('2')), slots.run('c', signal, task('3'))]);
    expect(results).toEqual(['1', '2', null]);
    expect(order).toEqual(['1', '2']);
  });

  it('abandonne l’attente au signal', async () => {
    const slots = createPreviewSlots({ total: 1, perAccount: 1, maxWaiting: 5 });
    const holding = slots.run('a', AbortSignal.timeout(1000), () => new Promise((done) => setTimeout(done, 100)));
    expect(await slots.run('b', AbortSignal.timeout(10), async () => 'jamais')).toBeNull();
    await holding;
  });
});

describe('le cache', () => {
  const memoryStore = (available = true) => {
    const entries = new Map<string, { readonly value: string; readonly ttl?: number }>();
    const store = {
      get: async (key: string) => entries.get(key)?.value ?? null,
      set: async (key: string, value: string, ttl?: number) => void entries.set(key, { value, ttl }),
      isAvailable: () => available,
    } as unknown as CacheStore;
    return { entries, store };
  };
  const preview: LinkPreview = { title: 'Titre', description: null, siteName: null, image: null };

  it('sert la seconde lecture sans requête, un site muet compris', async () => {
    const { store } = memoryStore();
    const answered = previewWith({ [PAGE]: page() }, { cache: createLinkPreviewCache(store) });
    const second = `${PAGE}/muet`;
    expect([await answered.read(), await answered.read()]).toEqual([onlyText, onlyText]);
    expect([await answered.read(ACCOUNT, second), await answered.read(ACCOUNT, second)]).toEqual([null, null]);
    expect(answered.network.requests).toHaveLength(2);
  });

  it('un délai dépassé ne se retient pas : le lecteur suivant redemande au site', async () => {
    const { store, entries } = memoryStore();
    const cache = createLinkPreviewCache(store);
    expect(await previewWith({ [PAGE]: 'hang' }, { cache, deadlineMs: 60 }).read()).toBeNull();
    expect(await previewWith({ [PAGE]: withImage(IMAGE), [IMAGE]: 'hang' }, { cache, deadlineMs: 60 }).read()).toEqual(onlyText);
    expect(entries.size).toBe(0);
    const answered = previewWith({ [PAGE]: withImage(IMAGE), [IMAGE]: imageAnswer(await picture(10, 10).png().toBuffer()) }, { cache });
    expect((await answered.read())?.image).toMatchObject({ width: 10 });
    expect(entries.size).toBe(1);
  });

  it('un site dont l’image ne se lit pas a répondu : ses textes se retiennent', async () => {
    const { store, entries } = memoryStore();
    await previewWith({ [PAGE]: withImage(IMAGE), [IMAGE]: { status: 404 } }, { cache: createLinkPreviewCache(store) }).read();
    expect(entries.size).toBe(1);
  });

  it('n’écrit jamais l’adresse, et garde un site muet moins longtemps', async () => {
    const { store, entries } = memoryStore();
    const cache = createLinkPreviewCache(store);
    await cache.write(new URL('https://secret.example.com/jeton'), preview);
    await cache.write(new URL('https://secret.example.com/muet'), null);
    expect(JSON.stringify([...entries])).not.toMatch(/secret|jeton/);
    expect([...entries.values()].map(({ ttl }) => ttl)).toEqual([PREVIEW_TTL_SECONDS, SILENT_TTL_SECONDS]);
  });

  it('sans Redis, n’écrit rien dans la mémoire du processus', async () => {
    const { store, entries } = memoryStore(false);
    await createLinkPreviewCache(store).write(new URL(PAGE), preview);
    expect(entries.size).toBe(0);
  });

  it('borne le volume écrit par fenêtre, puis recommence', async () => {
    const { store, entries } = memoryStore();
    let now = 0;
    const cache = createLinkPreviewCache(store, () => now);
    const heavy = { ...preview, image: { data: 'x'.repeat(MAX_CACHED_BYTES_PER_WINDOW / 2), width: 1, height: 1 } };
    for (const path of ['1', '2', '3']) await cache.write(new URL(`${PAGE}/${path}`), heavy);
    expect(entries.size).toBe(1);
    now = PREVIEW_TTL_SECONDS * 1000;
    await cache.write(new URL(`${PAGE}/4`), preview);
    expect(entries.size).toBe(2);
  });

  it('une entrée illisible est relue sur le site', async () => {
    const { store } = memoryStore();
    await store.set(linkPreviewCacheKey(new URL(PAGE)), '{"preview":{"title":3}}');
    expect(await createLinkPreviewCache(store).read(new URL(PAGE))).toBeUndefined();
  });
});

