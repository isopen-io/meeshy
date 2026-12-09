import { describe, expect, test } from 'bun:test';

import { loopSecondsOf, planFilm } from './film-plan';

const facts = (o: { periods?: readonly number[]; entrance?: number; settled?: number }) => ({ periods: o.periods ?? [], entrance: o.entrance ?? 0, settled: o.settled ?? 0 });

describe('loopSecondsOf — la durée d’une boucle sans couture', () => {
  test('des gestes commensurables bouclent sur leur plus petit multiple commun', () => {
    expect(loopSecondsOf([1.2, 2.4, 0.8], 6)).toBeCloseTo(2.4, 6);
    expect(loopSecondsOf([1.5, 2], 6)).toBeCloseTo(6, 6);
  });

  test('au-delà du plafond, la boucle du geste le plus long : une couture discrète plutôt qu’un film de trente secondes', () => {
    expect(loopSecondsOf([2.2, 2.4], 6)).toBeCloseTo(2.4, 6);
  });

  test('un geste plus long que le plafond garde sa durée entière', () => {
    expect(loopSecondsOf([12], 6)).toBeCloseTo(12, 6);
  });

  test('aucun geste : aucune boucle', () => {
    expect(loopSecondsOf([], 6)).toBe(0);
  });
});

describe('planFilm — le découpage d’un film en entrée et en boucle', () => {
  test('un dessin immobile est un film d’une image', () => {
    expect(planFilm(facts({}), { fps: 30, maxLoop: 6 })).toEqual({ frames: 1, loopFrom: 0, startMs: 0, poster: 'first', seam: false });
  });

  test('une boucle simple commence quand tous ses départs décalés sont passés, et pose son repos en tête', () => {
    expect(planFilm(facts({ periods: [2.4], settled: 1.4 }), { fps: 30, maxLoop: 6 })).toEqual({ frames: 72, loopFrom: 0, startMs: 1400, poster: 'rest', seam: false });
  });

  test('une entrée est jouée depuis le début, puis la boucle : la première image n’est pas tournée', () => {
    expect(planFilm(facts({ periods: [2.4], entrance: 1.5, settled: 1.4 }), { fps: 30, maxLoop: 6 })).toEqual({ frames: 45 + 72, loopFrom: 45, startMs: 0, poster: 'first', seam: false });
  });

  test('une entrée sans boucle se termine sur une image tenue', () => {
    expect(planFilm(facts({ entrance: 0.9 }), { fps: 30, maxLoop: 6 })).toEqual({ frames: 28, loopFrom: 27, startMs: 0, poster: 'first', seam: false });
  });

  test('des gestes incommensurables sont signalés : le film a une couture', () => {
    expect(planFilm(facts({ periods: [2.2, 2.4] }), { fps: 30, maxLoop: 6 }).seam).toBe(true);
  });
});
