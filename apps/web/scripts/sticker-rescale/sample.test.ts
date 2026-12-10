import { describe, expect, test } from 'bun:test';

import { sampleFilms, sampledFrames, shelfOf } from './sample';
import type { LegacyFilm } from './sources';

const film = (identity: string, lang = '*', loopFrom = 0): LegacyFilm => ({ identity, lang, path: `/films/${identity}.lottie`, loopFrom, digest: null });

describe('le rayon d’un film', () => {
  test('un dossier du catalogue, une langue d’un pack écrit, ou une famille de Mee', () => {
    expect(shelfOf(film('cat.animes.bisou'))).toBe('animes');
    expect(shelfOf(film('cat.moqueurs.abandonne', 'fr'))).toBe('moqueurs/fr');
    expect(shelfOf(film('cat.moqueurs.abandonne', 'ar'))).toBe('moqueurs/ar');
    expect(shelfOf(film('mee.duo-coucou'))).toBe('mee/duo');
    expect(shelfOf(film('mee.instant-matin'))).toBe('mee/instant');
    expect(shelfOf(film('mee.meo-salut'))).toBe('mee/meo');
  });
});

describe('l’échantillon que la parité et le rejeu relisent', () => {
  const shelf = Array.from({ length: 10 }, (_, at) => film(`cat.animes.n${String(at).padStart(2, '0')}`));
  const films = [...shelf, film('cat.moqueurs.a', 'fr'), film('cat.moqueurs.a', 'ar'), film('cat.moqueurs.b', 'ar'), film('mee.duo-x'), film('cat.duos.arc', '*', 21)];

  test('chaque rayon y est, chaque langue d’un pack écrit aussi, chacun par des films répartis sur tout le rayon', () => {
    const picked = sampleFilms(films, { perShelf: 3 });
    expect(picked.filter((one) => shelfOf(one) === 'animes').map((one) => one.identity)).toEqual(['cat.animes.n00', 'cat.animes.n03', 'cat.animes.n06']);
    expect(new Set(picked.map(shelfOf))).toEqual(new Set(['animes', 'moqueurs/fr', 'moqueurs/ar', 'mee/duo', 'duos']));
  });

  test('un film qui boucle à partir d’une image y est toujours : c’est lui qui porte le repère', () => {
    expect(sampleFilms([...shelf, film('cat.animes.zz', '*', 21)], { perShelf: 1 }).map((one) => one.identity)).toEqual(['cat.animes.n00', 'cat.animes.zz']);
  });

  test('le même catalogue donne le même échantillon, dans le même ordre', () => {
    expect(sampleFilms([...films].reverse(), { perShelf: 2 })).toEqual(sampleFilms(films, { perShelf: 2 }));
  });
});

describe('les instants qu’on compare', () => {
  test('la première image, le milieu, l’entrée dans la boucle et la dernière', () => {
    expect(sampledFrames({ ip: 0, op: 60, loopFrom: 0 })).toEqual([0, 30, 59]);
    expect(sampledFrames({ ip: 0, op: 141, loopFrom: 21 })).toEqual([0, 21, 70, 140]);
    expect(sampledFrames({ ip: 0, op: 1, loopFrom: 0 })).toEqual([0]);
  });
});
