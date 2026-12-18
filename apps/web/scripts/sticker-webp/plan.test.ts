import { describe, expect, test } from 'bun:test';

import { loopOf, planWebp, restTurn, rotatePlan, type WebpRhythm } from './plan';

const rhythm = (o: Partial<WebpRhythm>): WebpRhythm => ({ periodsMs: o.periodsMs ?? [], settledMs: o.settledMs ?? 0, entranceMs: o.entranceMs ?? 0 });
const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

describe('loopOf — la boucle d’un WebP, à la milliseconde', () => {
  test('un geste seul boucle sur sa durée exacte : 2,25 s reste 2 250 ms', () => {
    expect(loopOf([2250], 6000)).toEqual({ loopMs: 2250, seam: false });
  });

  test('des gestes commensurables bouclent sur leur plus petit multiple commun', () => {
    expect(loopOf([1125, 2250], 6000)).toEqual({ loopMs: 2250, seam: false });
    expect(loopOf([1300, 2600, 400], 6000)).toEqual({ loopMs: 5200, seam: false });
  });

  test('au-delà du plafond, la boucle du geste le plus long, et la couture se dit', () => {
    expect(loopOf([2200, 2600], 6000)).toEqual({ loopMs: 2600, seam: true });
  });

  test('un geste plus long que le plafond garde sa durée entière, sans couture', () => {
    expect(loopOf([7000], 6000)).toEqual({ loopMs: 7000, seam: false });
  });

  test('une boucle plus longue que ce que le format admet (10 s) s’y coupe, et la couture se dit', () => {
    expect(loopOf([12000], 6000)).toEqual({ loopMs: 10000, seam: true });
    expect(loopOf([7000, 11000], 6000)).toEqual({ loopMs: 10000, seam: true });
  });

  test('une durée se lit à la milliseconde : l’imprécision d’un flottant ne crée pas de couture', () => {
    expect(loopOf([2250.0000001, 1124.9999999], 6000)).toEqual({ loopMs: 2250, seam: false });
  });

  test('aucun geste : aucune boucle', () => {
    expect(loopOf([], 6000)).toEqual({ loopMs: 0, seam: false });
  });
});

describe('planWebp — les instants qu’un WebP montre', () => {
  test('un dessin sans geste sans fin est une image fixe, prise quand tout s’est posé', () => {
    expect(planWebp(rhythm({ entranceMs: 900, settledMs: 400 }), { fps: 12, maxLoopMs: 6000 })).toEqual({ startMs: 900, loopMs: 0, seam: false, times: [900], delays: [0] });
  });

  test('une boucle s’échantillonne à la cadence demandée, et ses durées tombent pile sur la boucle', () => {
    const plan = planWebp(rhythm({ periodsMs: [2250] }), { fps: 12, maxLoopMs: 6000 });
    expect(plan.times).toHaveLength(27);
    expect(plan.times[1]).toBeCloseTo(2250 / 27, 9);
    expect(plan.times[26]).toBeCloseTo((26 * 2250) / 27, 9);
    expect(sum(plan.delays)).toBe(2250);
    expect(plan.delays.every((delay) => delay === 83 || delay === 84)).toBe(true);
    expect(plan.delays.every(Number.isInteger)).toBe(true);
  });

  test('la boucle commence quand tous les départs décalés et les entrées sont passés', () => {
    const plan = planWebp(rhythm({ periodsMs: [2400], settledMs: 1400, entranceMs: 600 }), { fps: 10, maxLoopMs: 6000 });
    expect(plan.startMs).toBe(1400);
    expect(plan.times[0]).toBe(1400);
    expect(plan.times).toHaveLength(24);
    expect(sum(plan.delays)).toBe(2400);
  });

  test('une boucle très courte garde au moins deux images', () => {
    const plan = planWebp(rhythm({ periodsMs: [100] }), { fps: 12, maxLoopMs: 6000 });
    expect(plan.times).toEqual([0, 50]);
    expect(plan.delays).toEqual([50, 50]);
  });

  test('chaque image dure 8 ms au moins : la cadence se borne au plancher du format', () => {
    const plan = planWebp(rhythm({ periodsMs: [40] }), { fps: 1000, maxLoopMs: 6000 });
    expect(plan.delays.every((delay) => delay >= 8)).toBe(true);
    expect(sum(plan.delays)).toBe(40);
  });
});

describe('restTurn — la première image d’un WebP est la pose de repos', () => {
  test('l’image la plus proche du repos ouvre la boucle', () => {
    expect(restTurn([5, 3, 0, 4])).toBe(2);
  });

  test('à égalité, la DERNIÈRE de la plus longue attente : la lecture commence sur le geste', () => {
    expect(restTurn([3, 0, 0, 0, 2, 0, 1])).toBe(3);
  });

  test('une attente qui enjambe la fin de la boucle se compte en entier', () => {
    expect(restTurn([0, 0, 5, 0])).toBe(1);
  });

  test('tout au repos, ou une seule image : aucune rotation', () => {
    expect(restTurn([0, 0, 0])).toBe(0);
    expect(restTurn([7])).toBe(0);
    expect(restTurn([])).toBe(0);
  });
});

describe('rotatePlan — tourner une boucle garde ses durées avec leurs images', () => {
  test('les instants et les durées tournent ensemble, et la boucle garde sa longueur', () => {
    const plan = { startMs: 0, loopMs: 300, seam: false, times: [0, 100, 200], delays: [100, 90, 110] };
    expect(rotatePlan(plan, 1)).toEqual({ startMs: 0, loopMs: 300, seam: false, times: [100, 200, 0], delays: [90, 110, 100] });
    expect(rotatePlan(plan, 0)).toEqual(plan);
  });
});
