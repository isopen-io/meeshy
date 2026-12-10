import { describe, expect, test } from 'bun:test';

import type { FilmConversion } from './convert';
import type { LegacyFilm } from './sources';
import { storeDrift, storeFiles, storeWrites, type StoreDrift } from './store';

const film = (identity: string, lang = '*'): LegacyFilm => ({ identity, lang, path: `/films/${identity}.lottie`, loopFrom: 0, digest: null });

const converted = (identity: string, src: string, bytes: readonly number[], lang = '*'): FilmConversion => ({
  ok: true,
  film: film(identity, lang),
  source: '0123456789abcdef',
  asset: { src, sha256: `${src.slice(0, 16)}${'0'.repeat(48)}`, bytes: bytes.length },
  packed: new Uint8Array(bytes),
});

const refused: FilmConversion = { ok: false, film: film('cat.animes.lourd'), source: 'fedcba9876543210', problems: [{ reason: 'too-heavy', path: '', found: 100_000, limit: 98_304 }] };

describe('le magasin adressé par contenu', () => {
  test('un fichier par adresse, quel que soit le nombre d’identités qui le citent ; un film refusé n’écrit rien', () => {
    const files = storeFiles([converted('cat.calendrier.heure-1', 'aaaa.lottie', [1, 2], 'fr'), converted('cat.calendrier.heure-1', 'aaaa.lottie', [1, 2], 'en'), converted('mee.bravo', 'bbbb.lottie', [3]), refused]);
    expect([...files.keys()]).toEqual(['aaaa.lottie', 'bbbb.lottie']);
    expect([...(files.get('aaaa.lottie') ?? [])]).toEqual([1, 2]);
  });

  test('deux contenus sous la même adresse ne s’écrasent jamais en silence', () => {
    expect(() => storeFiles([converted('mee.a', 'aaaa.lottie', [1]), converted('mee.b', 'aaaa.lottie', [2])])).toThrow('aaaa.lottie');
  });

  test('l’écart au magasin nomme ce qui manque, ce qui diffère, et ce que l’index précédent citait et que la conversion ne cite plus', () => {
    const planned = new Map([
      ['aaaa.lottie', new Uint8Array([1])],
      ['bbbb.lottie', new Uint8Array([2])],
      ['cccc.lottie', new Uint8Array([3])],
    ]);
    const disk = new Map([
      ['aaaa.lottie', new Uint8Array([1])],
      ['bbbb.lottie', new Uint8Array([9])],
      ['dddd.lottie', new Uint8Array([4])],
    ]);
    const drift = storeDrift({ planned, previous: ['aaaa.lottie', 'dddd.lottie', 'eeee.lottie'], read: (src) => disk.get(src) ?? null });
    expect(drift).toEqual({ missing: ['cccc.lottie'], changed: ['bbbb.lottie'], uncited: ['dddd.lottie'] });
  });

  test('un magasin à jour ne rend aucun écart', () => {
    const planned = new Map([['aaaa.lottie', new Uint8Array([1])]]);
    expect(storeDrift({ planned, previous: ['aaaa.lottie'], read: () => new Uint8Array([1]) })).toEqual({ missing: [], changed: [], uncited: [] });
  });
});

describe('ce que la conversion écrit', () => {
  const drift: StoreDrift = { missing: ['cccc.lottie'], changed: ['bbbb.lottie'], uncited: ['dddd.lottie'] };

  test('elle écrit ce qui manque et ce qui diffère, et l’index s’il a changé — et ne retire rien du magasin', () => {
    expect(storeWrites({ drift, indexStale: true, refused: 0, lost: 0 })).toEqual({ files: ['cccc.lottie', 'bbbb.lottie'], index: true });
    expect(storeWrites({ drift, indexStale: false, refused: 0, lost: 0 })).toEqual({ files: ['cccc.lottie', 'bbbb.lottie'], index: false });
  });

  test('un film refusé n’écrit RIEN : l’index réécrit sans lui perdrait une identité que des messages citent déjà', () => {
    expect(storeWrites({ drift, indexStale: true, refused: 1, lost: 0 })).toEqual({ files: [], index: false });
  });

  test('une identité perdue n’écrit RIEN non plus : un film sorti des sources ne sort pas de l’index sans qu’on le décide', () => {
    expect(storeWrites({ drift, indexStale: true, refused: 0, lost: 1 })).toEqual({ files: [], index: false });
  });
});
