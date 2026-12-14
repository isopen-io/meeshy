import { describe, expect, test } from 'bun:test';

import { arcOf, gaugeOf, type Graduated } from './gauge';

const IDENTITY = [1, 0, 0, 1, 0, 0] as const;

const piece = (over: Partial<Graduated>): Graduated => ({
  index: 0,
  tag: 'path',
  d: null,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  rx: 0,
  cx: 0,
  cy: 0,
  r: 0,
  m: IDENTITY,
  fill: null,
  stroke: null,
  sw: 0,
  cap: 'round',
  opacity: 1,
  ...over,
});

const accepted = (verdict: ReturnType<typeof gaugeOf>) => {
  if (!('gauge' in verdict)) throw new Error(verdict.refused);
  return verdict.gauge;
};

describe('le centre et les angles d’un arc SVG (#23532)', () => {
  test('la demi-jauge part de neuf heures et tourne dans le sens des aiguilles', () => {
    const arc = arcOf(48, 148, 72, false, true, 164.1, 91.1);
    expect(arc.cx).toBeCloseTo(120, 1);
    expect(arc.cy).toBeCloseTo(148, 1);
    expect(Math.abs(((arc.start + 360) % 360) - 180)).toBeLessThan(0.1);
    expect(arc.sweep).toBeCloseTo(127.8, 1);
  });

  test('l’anneau presque plein garde son grand arc', () => {
    const arc = arcOf(120, 44, 62, true, true, 119.6, 44);
    expect(arc.cx).toBeCloseTo(120, 0);
    expect(arc.cy).toBeCloseTo(106, 0);
    expect(arc.sweep).toBeGreaterThan(359);
  });
});

describe('la jauge relue dans un dessin du pack « instants » (#23532)', () => {
  test('un anneau de batterie lit un pourcentage, part de midi et fait le tour', () => {
    const gauge = accepted(
      gaugeOf('batterie-anneau', [piece({ d: 'M120 44A62 62 0 1 1 119.6 44', stroke: { color: '#f97316' }, sw: 16 })], 'ligne.1', '100 %'),
    );
    expect(gauge).toMatchObject({ slot: 'ligne.1', reading: 'pourcentage', min: 0, max: 100, floor: 0.03, ceil: 0.999 });
    expect(gauge.pieces[0]).toMatchObject({ kind: 'arc', cx: 120, cy: 106, r: 62, start: -90, sweep: 360, width: 16 });
    expect(gauge.m).toBeUndefined();
  });

  test('une demi-jauge garde son bouton au bout de l’arc', () => {
    const gauge = accepted(
      gaugeOf(
        'vitesse-jauge',
        [
          piece({ index: 1, tag: 'circle', cx: 164.1, cy: 91.1, r: 10, fill: { color: '#ffffff' }, stroke: { color: '#fbbf24' }, sw: 4 }),
          piece({ d: 'M48 148A72 72 0 0 1 164.1 91.1', stroke: { color: '#f97316' }, sw: 18 }),
        ],
        'ligne.1',
        '128',
      ),
    );
    expect(gauge.pieces.map((p) => p.kind)).toEqual(['arc', 'bouton']);
    expect(gauge.pieces[0]).toMatchObject({ start: 180, sweep: 180 });
    expect(gauge.pieces[1]).toMatchObject({ on: 0, r: 10, fill: '#ffffff', stroke: '#fbbf24' });
  });

  test('une barre penchée garde la matrice de son dessin', () => {
    const tilted = [0.999391, -0.034899, 0.034899, 0.999391, -4.11, 4.26] as const;
    const gauge = accepted(gaugeOf('batterie-barre', [piece({ tag: 'rect', x: 34, y: 120, width: 110, height: 16, rx: 8, fill: { color: '#0d9488' }, m: tilted })], 'ligne.1', '64 %'));
    expect(gauge.pieces[0]).toMatchObject({ kind: 'barre', x: 34, width: 172, floor: 16 });
    expect(gauge.m).toEqual(tilted);
  });

  test('l’aiguille d’un compteur sort du cache du pivot et tourne sur 270°', () => {
    const gauge = accepted(gaugeOf('vitesse-cadran', [piece({ d: 'M120 120L168.4 88.1', stroke: { color: '#ef4444' }, sw: 5 })], 'ligne.1', '128'));
    expect(gauge.pieces[0]).toMatchObject({ kind: 'aiguille', cx: 120, cy: 120, from: 8, start: 135, sweep: 270 });
  });

  test('le secteur d’un minuteur devient l’anneau que le disque du centre laissait voir', () => {
    const gauge = accepted(gaugeOf('minuteur-cadran', [piece({ d: 'M120 120L120 58A62 62 0 0 1 149.8 174.3Z', fill: { color: '#6366f1' }, opacity: 0.9 })], 'ligne.1', '12:30'));
    expect(gauge.pieces[0]).toMatchObject({ kind: 'arc', cx: 120, cy: 120, r: 51, width: 22, cap: 'butt', start: -90, sweep: 360, opacity: 0.9 });
  });

  test('une lecture qui ne reproduit pas le dessin n’entre pas : la pièce reste dessinée', () => {
    const verdict = gaugeOf('batterie-anneau', [piece({ d: 'M120 44A62 62 0 1 1 119.6 44', stroke: { color: '#f97316' }, sw: 16 })], 'ligne.1', '20 %');
    expect(verdict).toEqual({ refused: 'l’exemple « 20 % » pose la pièce à 0.2, le dessin la montre à 1'.replace('’', "'") });
  });

  test('une pièce qu’aucune valeur écrite ne commande reste dans son dessin', () => {
    expect(gaugeOf('musique-lecteur', [], 'ligne.1', 'EN BOUCLE')).toEqual({ refused: 'aucune valeur écrite ne commande la pièce' });
  });
});

describe('la pile change de couleur avec sa charge (#23532)', () => {
  test('ses bandes reprennent les trois dégradés du générateur, quel que soit celui de l’exemple', () => {
    const gauge = accepted(
      gaugeOf(
        'batterie-pile',
        [piece({ tag: 'rect', x: 33, y: 77, width: 22, height: 74, rx: 15, fill: { gradient: { from: '#ef4444', to: '#fb7185', x1: 0, y1: 0, x2: 1, y2: 0 } } })],
        'ligne.1',
        '12 %',
      ),
    );
    const [bar] = gauge.pieces;
    expect(bar).toMatchObject({ kind: 'barre', width: 158, floor: 22, paint: { gradient: { from: '#22c55e' } } });
    if (bar?.kind !== 'barre') return;
    expect(bar.bands?.map((band) => band.upTo)).toEqual([0.2, 0.5]);
  });
});
