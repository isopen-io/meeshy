import { describe, expect, test } from 'bun:test';

import { strToU8, zipSync } from 'fflate';

import { packDotLottie } from './dotlottie';
import { CATALOGUE_FILM_BOUNDS, judgePackedFilm, refusalCause } from './film-format';

const fixed = (k: number | readonly number[]) => ({ a: 0, k });
const still = { ty: 'tr', a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100), sk: fixed(0), sa: fixed(0) };
const triangle = (apex: readonly [number, number | null]) => ({
  ty: 'sh',
  ks: { a: 0, k: { c: true, v: [[0, 0], [40, 0], apex], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] } },
});
const film = (side: number, apex: readonly [number, number | null] = [20, 30]) => ({
  v: '5.12.0',
  fr: 30,
  ip: 0,
  op: 60,
  w: side,
  h: side,
  nm: 'essai',
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'art',
      sr: 1,
      ip: 0,
      op: 60,
      st: 0,
      bm: 0,
      ks: { o: fixed(100), r: fixed(0), p: fixed([0, 0, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) },
      shapes: [{ ty: 'gr', it: [triangle(apex), { ty: 'fl', c: fixed([1, 0, 0, 1]), o: fixed(100), r: 1 }, still] }],
    },
  ],
});
const packed = (animation: unknown): Uint8Array => packDotLottie({ id: 'essai', animation });

describe('le format d’un film du catalogue', () => {
  test('un film écrit par l’exporteur est admis, dans un cadre du catalogue comme dans celui d’un créateur', () => {
    expect(judgePackedFilm(packed(film(240)))).toEqual([]);
    expect(judgePackedFilm(packed(film(276)))).toEqual([]);
  });

  test('une coordonnée vide est refusée, avec son chemin', () => {
    const [refusal] = judgePackedFilm(packed(film(240, [20, null])));
    expect(refusal).toEqual({ reason: 'malformed', path: 'layers[0].shapes[0].it[0].ks.k.v[2][1]' });
    expect(refusal === undefined ? '' : refusalCause(refusal)).toBe('format malformed layers[0].shapes[0].it[0].ks.k.v[2][1]');
  });

  test('un cadre hors du catalogue est refusé', () => {
    expect(judgePackedFilm(packed(film(512))).map((refusal) => refusal.reason)).toEqual(['frame']);
    expect(CATALOGUE_FILM_BOUNDS).toMatchObject({ minSide: 200, maxSide: 300, maxPackedBytes: 96 * 1024 });
  });

  test('un paquet qui porte autre chose que son manifeste et son film est refusé', () => {
    const stuffed = zipSync({ 'manifest.json': strToU8('{}'), 'animations/essai.json': strToU8(JSON.stringify(film(240))), 'images/visage.png': new Uint8Array(4) });
    const empty = zipSync({ 'manifest.json': strToU8('{}') });
    expect(judgePackedFilm(stuffed)).toEqual([{ reason: 'malformed', path: '' }]);
    expect(judgePackedFilm(empty)).toEqual([{ reason: 'malformed', path: '' }]);
  });
});
