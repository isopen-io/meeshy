import { describe, expect, test } from 'bun:test';

import type { FilmConversion } from './convert';
import { buildLegacyFilmIndex, legacyFilmAsset, lostIdentities, parseLegacyFilmIndex, serializeLegacyFilmIndex, type LegacyFilmIndex } from './legacy-index';
import type { LegacyFilm } from './sources';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const TOOLCHAIN = { fflate: '0.8.3' };

const film = (identity: string, lang: string): LegacyFilm => ({ identity, lang, path: `/films/${identity}.lottie`, loopFrom: 0, digest: null });

const ok = (identity: string, lang: string, sha256: string, bytes: number): FilmConversion => ({
  ok: true,
  film: film(identity, lang),
  source: '0123456789abcdef',
  asset: { src: `${sha256.slice(0, 16)}.lottie`, sha256, bytes },
  packed: new Uint8Array(bytes),
});

const conversions: readonly FilmConversion[] = [
  ok('mee.bravo', '*', SHA_B, 20),
  ok('cat.moqueurs.abandonne', 'fr', SHA_A, 10),
  ok('cat.moqueurs.abandonne', 'ar', SHA_B, 20),
  { ok: false, film: film('cat.animes.lourd', '*'), source: 'fedcba9876543210', problems: [{ reason: 'too-heavy', path: '', found: 100_000, limit: 98_304 }] },
];

const index = buildLegacyFilmIndex(conversions, TOOLCHAIN);

const reread = (raw: unknown): LegacyFilmIndex => {
  const reading = parseLegacyFilmIndex(raw);
  if (!reading.ok) throw new Error(reading.problems.join(', '));
  return reading.index;
};

const problemsOf = (raw: unknown): readonly string[] => {
  const reading = parseLegacyFilmIndex(raw);
  return reading.ok ? [] : reading.problems;
};

describe('l’index des identités héritées, remis aux manifestes des packs (C2b)', () => {
  test('chaque identité héritée nomme, dans chaque langue de son dessin, l’actif publié : son adresse, son empreinte, son poids, et le film d’où il vient', () => {
    expect(index).toEqual({
      version: 1,
      size: 512,
      toolchain: TOOLCHAIN,
      count: 3,
      films: [
        { id: 'cat.moqueurs.abandonne', lang: 'ar', src: `${SHA_B.slice(0, 16)}.lottie`, sha256: SHA_B, bytes: 20, source: '0123456789abcdef' },
        { id: 'cat.moqueurs.abandonne', lang: 'fr', src: `${SHA_A.slice(0, 16)}.lottie`, sha256: SHA_A, bytes: 10, source: '0123456789abcdef' },
        { id: 'mee.bravo', lang: '*', src: `${SHA_B.slice(0, 16)}.lottie`, sha256: SHA_B, bytes: 20, source: '0123456789abcdef' },
      ],
    });
  });

  test('l’adresse d’un actif est celle du magasin des packs : les seize premiers caractères de son empreinte, au format lottie', () => {
    expect(legacyFilmAsset({ sha256: SHA_A })).toBe('aaaaaaaaaaaaaaaa.lottie');
  });

  test('un film refusé n’entre pas dans l’index : il est dans le rapport, chiffré', () => {
    expect(index.films.map((entry) => entry.id)).not.toContain('cat.animes.lourd');
  });

  test('le texte de l’index porte une entrée par ligne, triées par identité puis par langue, et se relit à l’identique', () => {
    const text = serializeLegacyFilmIndex(index);
    const lines = text.split('\n');
    expect(lines.slice(0, 5)).toEqual(['{', '  "version": 1,', '  "size": 512,', '  "toolchain": {"fflate":"0.8.3"},', '  "count": 3,']);
    expect(lines.filter((line) => line.startsWith('    {')).map((line) => JSON.parse(line.replace(/,$/, '')) as { id: string; lang: string }).map(({ id, lang }) => `${id} ${lang}`)).toEqual([
      'cat.moqueurs.abandonne ar',
      'cat.moqueurs.abandonne fr',
      'mee.bravo *',
    ]);
    expect(text.endsWith('}\n')).toBe(true);
    expect(reread(JSON.parse(text))).toEqual(index);
    expect(serializeLegacyFilmIndex(reread(JSON.parse(text)))).toBe(text);
  });

  test('une entrée dont l’adresse n’est pas celle de son empreinte, ou qui sort de la forme d’un actif publié, est nommée par son chemin', () => {
    const tampered = (patch: Readonly<Record<string, unknown>>): unknown => ({ ...index, films: index.films.map((entry, at) => (at === 2 ? { ...entry, ...patch } : entry)) });
    expect(problemsOf(tampered({ src: `${SHA_A.slice(0, 16)}.lottie` }))).toEqual(['films.2.src']);
    expect(problemsOf(tampered({ sha256: 'B'.repeat(64) }))).toEqual(['films.2.sha256', 'films.2.src']);
    expect(problemsOf(tampered({ bytes: 96 * 1024 + 1 }))).toEqual(['films.2.bytes']);
    expect(problemsOf(tampered({ source: 'xyz' }))).toEqual(['films.2.source']);
    expect(problemsOf(tampered({ lang: 'zz' }))).toEqual(['films.2.lang']);
    expect(problemsOf(tampered({ id: 'pack.x.y' }))).toEqual(['films.2.id']);
    expect(problemsOf(tampered({ extra: true }))).toEqual(['films.2']);
    expect(problemsOf({ ...index, size: 240 })).toEqual(['size']);
  });

  test('une identité deux fois dans la même langue, ou un compte qui ment, rend l’index illisible', () => {
    expect(problemsOf({ ...index, films: [...index.films, index.films[0]], count: 4 })).toEqual(['films.3']);
    expect(problemsOf({ ...index, count: 2 })).toEqual(['count']);
  });

  test('deux langues d’une identité qui partagent un dessin partagent leur actif : une adresse, un fichier', () => {
    const shared = buildLegacyFilmIndex([ok('cat.calendrier.heure-1', 'fr', SHA_A, 10), ok('cat.calendrier.heure-1', 'en', SHA_A, 10)], TOOLCHAIN);
    expect(new Set(shared.films.map((entry) => entry.src)).size).toBe(1);
  });
});

describe('une identité ne quitte jamais l’index en silence', () => {
  test('les identités que l’index précédent portait et que le nouveau n’a plus sont nommées, langue comprise', () => {
    const next = buildLegacyFilmIndex([ok('cat.moqueurs.abandonne', 'fr', SHA_A, 10)], TOOLCHAIN);
    expect(lostIdentities({ previous: index, next })).toEqual(['cat.moqueurs.abandonne [ar]', 'mee.bravo [*]']);
  });

  test('un index qui garde ou gagne des identités n’en perd aucune ; un premier index non plus', () => {
    const grown = buildLegacyFilmIndex([...conversions, ok('mee.coucou', '*', SHA_A, 10)], TOOLCHAIN);
    expect(lostIdentities({ previous: index, next: grown })).toEqual([]);
    expect(lostIdentities({ previous: null, next: index })).toEqual([]);
  });
});
