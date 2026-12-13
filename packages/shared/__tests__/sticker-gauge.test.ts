import { describe, expect, it } from 'vitest';

import {
  readStickerGauges,
  stickerGaugeArcPath,
  stickerGaugeFraction,
  stickerGaugeSchema,
  stickerGaugeShapes,
  stickerGaugeValue,
  type StickerGauge,
} from '../types/sticker-gauge.js';

const ring = (over: Partial<StickerGauge> = {}): StickerGauge => ({
  slot: 'ligne1',
  reading: 'pourcentage',
  min: 0,
  max: 100,
  floor: 0.03,
  ceil: 0.999,
  pieces: [
    { kind: 'arc', cx: 120, cy: 106, r: 62, start: -90, sweep: 360, width: 16, cap: 'round', paint: { color: '#f97316' }, opacity: 1 },
  ],
  ...over,
});

describe('la valeur qu’une jauge lit dans le texte de son emplacement (#23532)', () => {
  it.each([
    ['pourcentage', '64 %', 64],
    ['pourcentage', 'Ciné 55 %', 55],
    ['pourcentage', '5%', 5],
    ['nombre', '8 432', 8432],
    ['nombre', '8 432 pas', 8432],
    ['nombre', '−2°', -2],
    ['nombre', '3,5', 3.5],
    ['nombre', 'J-12', 12],
    ['nombre', '٣٨°', 38],
    ['fraction', '3/7', 3 / 7],
    ['fraction', '124 sur 380', 124 / 380],
    ['duree', '4h12', 252],
    ['duree', '7 h 32', 452],
    ['duree', '12:30', 12.5],
    ['duree', 'dans 10 min', 10],
    ['duree', '40 s', 40 / 60],
    ['duree', '25', 25],
    ['heure', '17:04', 1024],
    ['heure', '8h', 480],
    ['distance', '3,2 km', 3.2],
    ['distance', '850 m', 0.85],
    ['distance', '5 430 km', 5430],
  ] as const)('%s lit « %s » comme %d', (reading, text, expected) => {
    expect(stickerGaugeValue(reading, text)).toBeCloseTo(expected, 9);
  });

  it('un texte sans nombre ne dit aucune valeur', () => {
    expect(stickerGaugeValue('pourcentage', 'en charge')).toBeNull();
    expect(stickerGaugeValue('fraction', '3 sur rien')).toBeNull();
    expect(stickerGaugeValue('heure', '25:70')).toBeNull();
  });
});

describe('la fraction peinte (#23532)', () => {
  it('se porte entre les bornes et reste dans [floor, ceil]', () => {
    expect(stickerGaugeFraction(ring(), '64 %')).toBeCloseTo(0.64, 9);
    expect(stickerGaugeFraction(ring(), '0 %')).toBe(0.03);
    expect(stickerGaugeFraction(ring(), '140 %')).toBe(0.999);
  });

  it('se retourne quand la jauge se remplit à mesure que la valeur baisse', () => {
    const arrival = ring({ reading: 'duree', min: 0, max: 36, invert: true, floor: 0, ceil: 1 });
    expect(stickerGaugeFraction(arrival, '9 min')).toBeCloseTo(0.75, 9);
    expect(stickerGaugeFraction(arrival, '50 min')).toBe(0);
  });

  it('suit une échelle logarithmique, et une valeur nulle part du bas', () => {
    const distance = ring({ reading: 'distance', min: 0.1, max: 10_000, log: true, floor: 0, ceil: 1 });
    expect(stickerGaugeFraction(distance, '3,2 km')).toBeCloseTo((Math.log10(3.2) + 1) / 5, 9);
    expect(stickerGaugeFraction(distance, '0 km')).toBe(0);
  });

  it('ne peint rien pour un texte qui ne dit aucune valeur', () => {
    expect(stickerGaugeFraction(ring(), 'pleine')).toBeNull();
  });
});

describe('les pièces posées (#23532)', () => {
  it('un arc court de son départ sur la part de son balayage', () => {
    const [arc] = stickerGaugeShapes(ring(), 0.25);
    expect(arc).toMatchObject({ kind: 'arc', from: -90, to: 0 });
  });

  it('une barre s’allonge sans passer sous son plancher', () => {
    const bar = ring({ pieces: [{ kind: 'barre', x: 34, y: 120, width: 172, height: 16, radius: 8, floor: 16, paint: { color: '#0d9488' }, opacity: 1 }] });
    expect(stickerGaugeShapes(bar, 0.5)[0]).toMatchObject({ width: 86 });
    expect(stickerGaugeShapes(bar, 0.01)[0]).toMatchObject({ width: 16 });
  });

  it('une aiguille tourne autour de son pivot', () => {
    const needle = ring({ pieces: [{ kind: 'aiguille', cx: 120, cy: 120, from: 8, to: 58, start: 135, sweep: 270, width: 5, cap: 'round', paint: { color: '#ef4444' }, opacity: 1 }] });
    const [shape] = stickerGaugeShapes(needle, 0.5);
    expect(shape?.kind).toBe('aiguille');
    if (shape?.kind !== 'aiguille') return;
    expect(shape.x2).toBeCloseTo(120, 9);
    expect(shape.y2).toBeCloseTo(62, 9);
  });

  it('un bouton se pose au bout de la pièce qu’il suit', () => {
    const half = ring({
      pieces: [
        { kind: 'arc', cx: 120, cy: 148, r: 72, start: 180, sweep: 180, width: 18, cap: 'round', paint: { color: '#f97316' }, opacity: 1 },
        { kind: 'bouton', on: 0, r: 10, fill: '#ffffff', stroke: '#fbbf24', strokeWidth: 4 },
      ],
    });
    const knob = stickerGaugeShapes(half, 0.5)[1];
    expect(knob).toMatchObject({ kind: 'bouton', r: 10 });
    if (knob?.kind !== 'bouton') return;
    expect(knob.cx).toBeCloseTo(120, 9);
    expect(knob.cy).toBeCloseTo(76, 9);
  });

  it('le tracé SVG d’un arc passe par son milieu, ce qui ferme aussi un tour presque entier', () => {
    expect(stickerGaugeArcPath({ cx: 0, cy: 0, r: 10, from: 0, to: 180 })).toBe('M10 0A10 10 0 0 1 0 10A10 10 0 0 1 -10 0');
    expect(stickerGaugeArcPath({ cx: 0, cy: 0, r: 10, from: 0, to: 0 })).toBe('');
  });
});

describe('ce qu’une jauge publiée doit être (#23532)', () => {
  it('le schéma strict prend une jauge cohérente', () => {
    expect(stickerGaugeSchema.safeParse(ring()).success).toBe(true);
  });

  it.each([
    ['des bornes inversées', ring({ min: 100, max: 0 })],
    ['une échelle logarithmique qui part de zéro', ring({ log: true })],
    ['un plancher au-dessus du plafond', ring({ floor: 0.9, ceil: 0.1 })],
    ['un bouton qui suit une pièce posée après lui', ring({ pieces: [{ kind: 'bouton', on: 0, r: 4, fill: '#ffffff', stroke: null, strokeWidth: 0 }] })],
    ['une couleur hors du format', ring({ pieces: [{ kind: 'arc', cx: 0, cy: 0, r: 4, start: 0, sweep: 90, width: 2, cap: 'round', paint: { color: 'red' }, opacity: 1 }] })],
  ])('il refuse %s', (_, gauge) => {
    expect(stickerGaugeSchema.safeParse(gauge).success).toBe(false);
  });

  it('la lecture retire la jauge qu’elle ne comprend pas et garde les autres', () => {
    const future = { ...ring(), pieces: [{ kind: 'ressort', spires: 6 }] };
    expect(readStickerGauges([future, ring()], ['ligne1'])).toEqual([ring()]);
  });

  it('la lecture retire une jauge qui lit un emplacement absent, et tout ce qui n’est pas une liste', () => {
    expect(readStickerGauges([ring({ slot: 'ligne9' })], ['ligne1'])).toEqual([]);
    expect(readStickerGauges({ slot: 'ligne1' }, ['ligne1'])).toEqual([]);
  });
});

describe('une peinture qui change avec la valeur (#23532)', () => {
  const pile = ring({
    pieces: [
      {
        kind: 'barre',
        x: 33,
        y: 77,
        width: 158,
        height: 74,
        radius: 15,
        floor: 22,
        paint: { color: '#22c55e' },
        bands: [
          { upTo: 0.2, paint: { color: '#ef4444' } },
          { upTo: 0.5, paint: { color: '#f59e0b' } },
        ],
        opacity: 1,
      },
    ],
  });

  it('la pile rougit sous 20 %, jaunit jusqu’à la moitié, verdit au-delà', () => {
    expect(stickerGaugeShapes(pile, 0.12)[0]).toMatchObject({ paint: { color: '#ef4444' } });
    expect(stickerGaugeShapes(pile, 0.5)[0]).toMatchObject({ paint: { color: '#f59e0b' } });
    expect(stickerGaugeShapes(pile, 0.64)[0]).toMatchObject({ paint: { color: '#22c55e' } });
  });

  it('des bandes qui ne montent pas sont refusées', () => {
    const [bar] = pile.pieces;
    if (bar?.kind !== 'barre') throw new Error('barre attendue');
    expect(stickerGaugeSchema.safeParse({ ...pile, pieces: [{ ...bar, bands: [...(bar.bands ?? [])].reverse() }] }).success).toBe(false);
  });
});
