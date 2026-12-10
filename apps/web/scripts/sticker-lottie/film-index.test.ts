import { describe, expect, test } from 'bun:test';

import { EMPTY_FILM_INDEX, filmDigest, filmSourceHash, mergeFilmIndex, parseFilmIndex, serializeFilms, serializeMissing, type FilmVerdict } from './film-index';

const TEN = filmDigest(new Uint8Array(10));

const verdict = (o: Partial<FilmVerdict> & { readonly name: string }): FilmVerdict => ({
  dir: 'animes',
  hash: 'aaaaaaaa',
  worst: 0,
  cut: 0,
  mean: 0,
  bytes: 10,
  frames: 60,
  seam: false,
  lossy: [],
  film: { bytes: new Uint8Array(10), loopFrom: 0 },
  cause: null,
  ...o,
});

describe('l’index des films du catalogue', () => {
  test('l’empreinte d’un dessin ne dépend que de son texte, et tient en huit caractères', () => {
    expect(filmSourceHash('<svg/>')).toBe(filmSourceHash('<svg/>'));
    expect(filmSourceHash('<svg/>')).not.toBe(filmSourceHash('<svg />'));
    expect(filmSourceHash('<svg/>')).toMatch(/^[0-9a-f]{8}$/);
  });

  test('l’empreinte d’un film est celle de ses octets, en seize caractères', () => {
    expect(filmDigest(new Uint8Array([1, 2, 3]))).toBe('039058c6f2c0cb49');
    expect(filmDigest(new Uint8Array([1, 2, 3]))).not.toBe(filmDigest(new Uint8Array([1, 2, 4])));
  });

  test('un film jugé bon entre sous `films` avec l’empreinte du dessin, l’image où sa boucle commence et sa propre empreinte', () => {
    const index = mergeFilmIndex(EMPTY_FILM_INDEX, [verdict({ name: 'duo-calin', film: { bytes: new Uint8Array(10), loopFrom: 45 } })], 30);
    expect(index.films).toEqual({ animes: { 'duo-calin': ['aaaaaaaa', 45, TEN] } });
    expect(index.sans).toEqual({});
  });

  test('un film refusé entre sous `sans` avec sa cause, et quitte `films` s’il y était', () => {
    const before = mergeFilmIndex(EMPTY_FILM_INDEX, [verdict({ name: 'calin' })], 30);
    const after = mergeFilmIndex(before, [verdict({ name: 'calin', hash: 'bbbbbbbb', film: null, cause: 'parité 12.0 %' })], 30);
    expect(after.films).toEqual({});
    expect(after.sans).toEqual({ animes: { calin: ['bbbbbbbb', 'parité 12.0 %'] } });
  });

  test('un retournage qui passe retire le sticker de `sans`', () => {
    const before = mergeFilmIndex(EMPTY_FILM_INDEX, [verdict({ name: 'calin', film: null, cause: 'parité 12.0 %' })], 30);
    expect(mergeFilmIndex(before, [verdict({ name: 'calin' })], 30).sans).toEqual({});
  });

  test('les dossiers non retournés sont gardés tels quels', () => {
    const before = mergeFilmIndex(EMPTY_FILM_INDEX, [verdict({ dir: 'v1', name: 'avion' })], 30);
    const after = mergeFilmIndex(before, [verdict({ name: 'calin' })], 30);
    expect(Object.keys(after.films)).toEqual(['animes', 'v1']);
  });

  test('l’écriture est stable : dossiers et noms triés, une ligne par dossier, saut de ligne final', () => {
    const index = mergeFilmIndex(EMPTY_FILM_INDEX, [verdict({ name: 'b' }), verdict({ name: 'a' }), verdict({ dir: 'v1', name: 'z' })], 30);
    const text = serializeFilms(index);
    expect(text.endsWith('\n')).toBe(true);
    expect(text.indexOf('"a"')).toBeLessThan(text.indexOf('"b"'));
    expect(text.indexOf('"animes"')).toBeLessThan(text.indexOf('"v1"'));
    expect(serializeFilms(parseFilmIndex(text, serializeMissing(index)))).toBe(text);
  });

  test('les films et les causes d’absence s’écrivent dans deux fichiers : un client ne télécharge que les films', () => {
    const index = mergeFilmIndex(EMPTY_FILM_INDEX, [verdict({ name: 'a' }), verdict({ name: 'b', film: null, cause: 'parité 12.0 %' })], 30);
    expect(JSON.parse(serializeFilms(index))).toEqual({ version: 1, fps: 30, written: { calendrier: ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'], moqueurs: ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'] }, films: { animes: { a: ['aaaaaaaa', 0, TEN] } } });
    expect(JSON.parse(serializeMissing(index))).toEqual({ version: 1, sans: { animes: { b: ['aaaaaaaa', 'parité 12.0 %'] } } });
    expect(parseFilmIndex(serializeFilms(index), serializeMissing(index))).toEqual(index);
  });

  test('un index absent se lit vide', () => {
    expect(parseFilmIndex(null, null)).toEqual(EMPTY_FILM_INDEX);
  });
});
