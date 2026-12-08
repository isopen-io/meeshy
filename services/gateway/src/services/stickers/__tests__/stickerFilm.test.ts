import { inflateRawSync } from 'node:zlib';
import { CREATOR_STICKER_FILM_BOUNDS } from '@meeshy/shared/utils/sticker-film-format';
import { normalizeStickerFilm, stickerFilmGate } from '../stickerFilm';

const fixed = (k: number | readonly number[]) => ({ a: 0, k });
const still = { ty: 'tr', a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100), sk: fixed(0), sa: fixed(0) };
const disc = { ty: 'gr', it: [{ ty: 'el', p: fixed([120, 120]), s: fixed([80, 80]) }, { ty: 'fl', c: fixed([1, 0.4, 0.2, 1]), o: fixed(100), r: 1 }, still] };
const layer = (shapes: readonly unknown[] = [disc]) => ({
  ddd: 0,
  ind: 1,
  ty: 4,
  nm: 'art',
  sr: 1,
  ip: 0,
  op: 90,
  st: 0,
  bm: 0,
  ks: { o: fixed(100), r: fixed(0), p: fixed([0, 0, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) },
  shapes,
});
const film = (over: Record<string, unknown> = {}) => ({ v: '5.12.0', fr: 30, ip: 0, op: 90, w: 240, h: 240, nm: 'essai', ddd: 0, assets: [], layers: [layer()], ...over });
const bytesOf = (value: unknown): Buffer => Buffer.from(JSON.stringify(value), 'utf8');
const normalize = (source: Buffer) => normalizeStickerFilm(source, 'chats.dodo');
const reasonsOf = async (source: Buffer): Promise<readonly string[]> => {
  const outcome = await normalize(source);
  return outcome.ok ? [] : outcome.refusals.map((refusal) => refusal.reason);
};

/** Le JSON du film tel que le paquet le garde : la seconde entrée du zip, lue depuis son en-tête local. */
function keptAnimation(packed: Buffer): unknown {
  const end = packed.length - 22;
  const second = packed.readUInt32LE(end + 16) + 46 + packed.readUInt16LE(packed.readUInt32LE(end + 16) + 28);
  const local = packed.readUInt32LE(second + 42);
  const start = local + 30 + packed.readUInt16LE(local + 26) + packed.readUInt16LE(local + 28);
  return JSON.parse(inflateRawSync(packed.subarray(start, start + packed.readUInt32LE(second + 20))).toString('utf8'));
}

describe('normalizeStickerFilm — la seule porte d’entrée du film d’un sticker (#22860)', () => {
  it('empaquette un film admis, et dit sa durée', async () => {
    const outcome = await normalize(bytesOf(film()));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.film.frames).toBe(90);
    expect(outcome.film.loopFrom).toBe(0);
    expect(outcome.film.bytes.subarray(0, 4).toString('latin1')).toBe('PK\u0003\u0004');
    expect(keptAnimation(outcome.film.bytes)).toEqual({ ...film(), nm: 'chats.dodo', layers: [{ ...layer(), nm: '' }] });
  });

  it('dit où commence la boucle d’une fusion', async () => {
    const outcome = await normalize(bytesOf(film({ op: 228, markers: [{ cm: 'boucle', tm: 48, dr: 180 }] })));
    expect(outcome.ok && outcome.film.loopFrom).toBe(48);
    expect(outcome.ok && outcome.film.frames).toBe(228);
  });

  it('garde le film sous sa forme canonique : ni espaces, ni clé écrite deux fois', async () => {
    const spaced = Buffer.from(JSON.stringify(film(), null, 4).replace('"nm": "essai"', '"nm": "double", "nm": "essai"'), 'utf8');
    const outcome = await normalize(spaced);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.film.bytes.equals(((await normalize(bytesOf(film()))) as { film: { bytes: Buffer } }).film.bytes)).toBe(true);
  });

  it('refuse ce qui n’est pas du JSON, sans lever', async () => {
    expect(await reasonsOf(Buffer.from('PK\u0003\u0004 pas du json', 'latin1'))).toEqual(['malformed']);
    expect(await reasonsOf(Buffer.alloc(0))).toEqual(['malformed']);
    expect(await reasonsOf(Buffer.from('['.repeat(200_000), 'utf8'))).toEqual(['malformed']);
  });

  it('refuse un film trop lourd avant même de le lire', async () => {
    const outcome = await normalize(Buffer.alloc(CREATOR_STICKER_FILM_BOUNDS.maxJsonBytes + 1, 0x20));
    expect(outcome).toEqual({
      ok: false,
      refusals: [{ reason: 'too-heavy', path: '', found: CREATOR_STICKER_FILM_BOUNDS.maxJsonBytes + 1, limit: CREATOR_STICKER_FILM_BOUNDS.maxJsonBytes }],
    });
  });

  it('refuse un film dont le paquet dépasse son poids, même si son JSON passe', async () => {
    const noise = (n: number): number => Math.round(((Math.sin(n * 12.9898) * 43758.5453) % 1) * 2_000_000) / 10_000;
    const points = (salt: number) => Array.from({ length: 6_000 }, (_, index) => [noise(index * 2 + salt), noise(index * 2 + salt + 1)]);
    const scribble = { ty: 'sh', ks: { a: 0, k: { c: false, v: points(1), i: points(20_001), o: points(40_001) } } };
    const noisy = [{ ty: 'gr', it: [scribble, { ty: 'st', c: fixed([0, 0, 0, 1]), o: fixed(100), w: fixed(2), lc: 2, lj: 2, ml: 4 }, still] }];
    expect(bytesOf(film({ layers: [layer(noisy)] })).length).toBeLessThan(CREATOR_STICKER_FILM_BOUNDS.maxJsonBytes);
    const outcome = await normalize(bytesOf(film({ layers: [layer(noisy)] })));
    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? [] : outcome.refusals.map((refusal) => [refusal.reason, refusal.limit])).toEqual([['too-heavy', CREATOR_STICKER_FILM_BOUNDS.maxPackedBytes]]);
  });

  it('refuse ce que la loi du format refuse, avec ses raisons', async () => {
    expect(await reasonsOf(bytesOf(film({ assets: [{ id: 'image_0', p: 'https://ailleurs.example/visage.png' }] })))).toEqual(['external-asset']);
    expect(await reasonsOf(bytesOf(film({ w: 512, h: 512 })))).toEqual(['frame']);
    expect(await reasonsOf(bytesOf(film({ layers: [{ ...layer(), ty: 5 }] })))).toEqual(['unknown-layer']);
    expect(await reasonsOf(Buffer.from(JSON.stringify(film()).replace('"nm":"essai"', '"nm":"essai","__proto__":{"polluted":true}'), 'utf8'))).toEqual(['unknown-key']);
  });

  it('ne garde aucun texte libre : chaque nom est vidé, et le film prend le nom de son sticker', async () => {
    const chatty = film({ nm: 'x'.repeat(80), layers: [{ ...layer(), nm: 'écrit par un inconnu \ud83d' }] });
    const outcome = await normalize(bytesOf(chatty));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const kept = JSON.stringify(keptAnimation(outcome.film.bytes));
    expect(kept).not.toContain('inconnu');
    expect(kept).not.toContain('xxxx');
    expect(outcome.film.bytes.equals(((await normalize(bytesOf(film()))) as { film: { bytes: Buffer } }).film.bytes)).toBe(true);
  });

  it('lit un film précédé d’une marque d’ordre d’octets, et ne la garde pas', async () => {
    const marked = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytesOf(film())]);
    const outcome = await normalize(marked);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.film.bytes.equals(((await normalize(bytesOf(film()))) as { film: { bytes: Buffer } }).film.bytes)).toBe(true);
  });

  it('pèse le film qu’elle GARDE, pas celui qu’on lui tend : une source écrite court ne passe pas sous la borne', async () => {
    const points = Array.from({ length: 12_000 }, () => [0.000001, 0.000001]);
    const dust = { ty: 'sh', ks: { a: 0, k: { c: false, v: points, i: points, o: points } } };
    const shapes = [{ ty: 'gr', it: [dust, { ty: 'st', c: fixed([0, 0, 0, 1]), o: fixed(100), w: fixed(2), lc: 2, lj: 2, ml: 4 }, still] }];
    const kept = JSON.stringify({ ...film({ layers: [{ ...layer(shapes), nm: '' }] }), nm: 'chats.dodo' });
    const source = Buffer.from(JSON.stringify(film({ layers: [layer(shapes)] })).split('0.000001').join('1e-6'), 'utf8');
    expect(source.length).toBeLessThan(CREATOR_STICKER_FILM_BOUNDS.maxJsonBytes);
    expect(kept.length).toBeGreaterThan(CREATOR_STICKER_FILM_BOUNDS.maxJsonBytes);
    expect(await normalize(source)).toEqual({
      ok: false,
      refusals: [{ reason: 'too-heavy', path: '', found: kept.length, limit: CREATOR_STICKER_FILM_BOUNDS.maxJsonBytes }],
    });
  });
});

describe('stickerFilmGate — juger un film ne retient jamais la boucle d’événements (#22860, audit)', () => {
  it('rend la main entre la lecture, le jugement et la réécriture d’un film admis', async () => {
    const pauses: number[] = [];
    const gate = stickerFilmGate({ pause: async () => void pauses.push(pauses.length) });
    expect((await gate(bytesOf(film()), 'chats.dodo')).ok).toBe(true);
    expect(pauses).toHaveLength(3);
  });

  it('ne rend pas la main pour un film refusé à son poids : il n’a rien coûté', async () => {
    const pauses: number[] = [];
    const gate = stickerFilmGate({ pause: async () => void pauses.push(pauses.length) });
    await gate(Buffer.alloc(CREATOR_STICKER_FILM_BOUNDS.maxJsonBytes + 1, 0x20), 'chats.dodo');
    expect(pauses).toHaveLength(0);
  });

  it('juge un film à la fois, dans l’ordre d’arrivée, quel que soit leur poids', async () => {
    const points = Array.from({ length: 9_000 }, (_, index) => [index % 240, (index * 7) % 240]);
    const heavyShape = { ty: 'sh', ks: { a: 0, k: { c: false, v: points, i: points, o: points } } };
    const heavy = film({ layers: [layer([{ ty: 'gr', it: [heavyShape, { ty: 'fl', c: fixed([1, 0.4, 0.2, 1]), o: fixed(100), r: 1 }, still] }])] });
    const gate = stickerFilmGate();
    const finished: string[] = [];
    const settled = (name: string) => (outcome: { ok: boolean }) => void finished.push(`${name}:${outcome.ok}`);
    await Promise.all([
      gate(bytesOf(heavy), 'lourd').then(settled('lourd')),
      gate(bytesOf(film()), 'leger').then(settled('leger')),
      gate(Buffer.from('pas du json'), 'faux').then(settled('faux')),
      gate(bytesOf(film()), 'dernier').then(settled('dernier')),
    ]);
    expect(finished).toEqual(['lourd:true', 'leger:true', 'faux:false', 'dernier:true']);
  });

  it('continue de juger après un film dont l’empaquetage a levé', async () => {
    const gate = stickerFilmGate();
    await expect(gate(bytesOf(film()), '../ailleurs')).rejects.toThrow(/identifiant/);
    expect((await gate(bytesOf(film()), 'chats.dodo')).ok).toBe(true);
  });
});
