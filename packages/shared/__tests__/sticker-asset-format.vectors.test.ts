import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  CREATOR_STICKER_FILM_BOUNDS,
  PUBLICATION_STICKER_FILM_BOUNDS,
  judgeStickerFilm,
  stickerFilmTiming,
  type StickerFilmBounds,
  type StickerFilmRefusal,
  type StickerFilmTiming,
  type StickerFilmWeight,
} from '../utils/sticker-film-format';
import { STICKER_WEBP_BOUNDS, judgeStickerWebp, type StickerWebpBounds, type StickerWebpVerdict } from '../utils/sticker-webp-format';

type Labeled<T> = T & { readonly _label: string };

type Fill = { readonly at: number; readonly count: number; readonly byte: number };

type WebpVectors = {
  readonly bounds: StickerWebpBounds;
  readonly cases: readonly Labeled<{ readonly hex: string; readonly fill?: Fill; readonly expected: StickerWebpVerdict }>[];
};

type FilmCase = Labeled<{ readonly film: unknown; readonly weight: StickerFilmWeight; readonly expected: readonly StickerFilmRefusal[] }>;

type LottieVectors = {
  readonly profiles: { readonly publication: StickerFilmBounds; readonly counting: StickerFilmBounds };
  readonly cases: readonly FilmCase[];
  readonly timing: readonly Labeled<{ readonly film: unknown; readonly expected: StickerFilmTiming | null }>[];
  readonly counting: readonly FilmCase[];
};

const read = <T,>(name: string): T =>
  JSON.parse(readFileSync(new URL(`../fixtures/sticker-asset-format/${name}`, import.meta.url), 'utf8')) as T;

const webp = read<WebpVectors>('webp.vectors.json');
const lottie = read<LottieVectors>('lottie.vectors.json');

const hexBytes = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

/** Les octets d'un cas : son hexadécimal, et le remplissage inséré à sa place. */
const bytesOf = ({ hex, fill }: { readonly hex: string; readonly fill?: Fill }): Uint8Array => {
  const head = hexBytes(hex);
  if (fill === undefined) return head;
  const out = new Uint8Array(head.length + fill.count);
  out.set(head.subarray(0, fill.at), 0);
  out.fill(fill.byte, fill.at, fill.at + fill.count);
  out.set(head.subarray(fill.at), fill.at + fill.count);
  return out;
};

describe('le format WebP d’un sticker (#23143)', () => {
  it('a les plafonds des vecteurs : 512 px, 100 Ko fixe, 500 Ko animé, des images de 8 ms au moins, 10 s au plus', () => {
    expect(STICKER_WEBP_BOUNDS).toEqual(webp.bounds);
  });

  it.each(webp.cases.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    expect(judgeStickerWebp(bytesOf(vector))).toEqual(vector.expected);
  });

  it('chaque cas rejoue des octets du bon poids : le remplissage tombe là où le RIFF le compte', () => {
    const heavy = webp.cases.filter((vector) => vector.fill !== undefined);
    expect(heavy.length).toBeGreaterThan(0);
    heavy.forEach((vector) => {
      const bytes = bytesOf(vector);
      const declared = bytes[4]! + bytes[5]! * 0x100 + bytes[6]! * 0x10000 + bytes[7]! * 0x1000000;
      expect(declared === 0 || declared + 8 === bytes.length).toBe(true);
    });
  });

  it('se juge avec d’autres plafonds quand on les lui donne', () => {
    const small: StickerWebpBounds = { ...STICKER_WEBP_BOUNDS, maxSide: 1, maxStillBytes: 37, maxAnimatedBytes: 1_000 };
    const pixel = webp.cases.find((vector) => vector._label === 'un WebP sans perte de 1 px, la forme simple');
    expect(pixel).toBeDefined();
    expect(judgeStickerWebp(bytesOf(pixel!), small)).toEqual({ ok: false, refusals: [{ reason: 'too-heavy', found: 38, limit: 37 }] });
  });

  it('juge la durée d’une animation avec les plafonds qu’on lui donne : deux images de 100 ms', () => {
    const animation = webp.cases.find((vector) => vector._label === 'un WebP animé de deux images');
    expect(animation).toBeDefined();
    const strict: StickerWebpBounds = { ...STICKER_WEBP_BOUNDS, minFrameDurationMs: 101, maxDurationMs: 199 };
    expect(judgeStickerWebp(bytesOf(animation!), strict)).toEqual({
      ok: false,
      refusals: [
        { reason: 'too-long', found: 200, limit: 199 },
        { reason: 'frame-too-short', found: 100, limit: 101 },
      ],
    });
    expect(judgeStickerWebp(bytesOf(animation!), { ...STICKER_WEBP_BOUNDS, minFrameDurationMs: 100, maxDurationMs: 200 }).ok).toBe(true);
  });

  it('refuse sans le lire ce qui dépasse le plus grand des deux plafonds, même si le fixe est le plus grand', () => {
    const inverted: StickerWebpBounds = { ...STICKER_WEBP_BOUNDS, maxSide: 512, maxStillBytes: 40, maxAnimatedBytes: 10 };
    expect(judgeStickerWebp(new Uint8Array(41), inverted)).toEqual({ ok: false, refusals: [{ reason: 'too-heavy', found: 41, limit: 40 }] });
  });

  it('refuse ce qui ne fait même pas un en-tête', () => {
    expect(judgeStickerWebp(new Uint8Array(0))).toEqual({ ok: false, refusals: [{ reason: 'malformed' }] });
    expect(judgeStickerWebp(hexBytes('524946460400000057454250'))).toEqual({ ok: false, refusals: [{ reason: 'malformed' }] });
  });
});

describe('le film d’un sticker publié (#23143)', () => {
  it('le profil de publication est celui des vecteurs : toile 512, 96 Ko, repère « loop »', () => {
    expect(PUBLICATION_STICKER_FILM_BOUNDS).toEqual(lottie.profiles.publication);
  });

  it('le profil du créateur reste celui de la toile 240 et du repère « boucle », jusqu’à G2', () => {
    expect(CREATOR_STICKER_FILM_BOUNDS).toMatchObject({ minSide: 240, maxSide: 240, maxPackedBytes: 64 * 1024, loopMarker: 'boucle' });
  });

  it.each(lottie.cases.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    expect(judgeStickerFilm(vector.film, vector.weight, PUBLICATION_STICKER_FILM_BOUNDS)).toEqual(vector.expected);
  });

  it.each(lottie.timing.map((vector) => [vector._label, vector] as const))('durée : %s', (_label, vector) => {
    expect(stickerFilmTiming(vector.film, PUBLICATION_STICKER_FILM_BOUNDS)).toEqual(vector.expected);
  });

  it('le profil de comptage est celui de la publication, à quatre plafonds de complexité près', () => {
    expect(lottie.profiles.counting).toEqual({ ...PUBLICATION_STICKER_FILM_BOUNDS, maxItems: 8, maxKeyframes: 4, maxVertices: 8, maxDepth: 3 });
  });

  it.each(lottie.counting.map((vector) => [vector._label, vector] as const))('comptage : %s', (_label, vector) => {
    expect(judgeStickerFilm(vector.film, vector.weight, lottie.profiles.counting)).toEqual(vector.expected);
  });
});
