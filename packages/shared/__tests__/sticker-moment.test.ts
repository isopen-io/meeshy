import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  STICKER_MOMENT_DIMENSIONS,
  STICKER_MOMENTS_OF_DAY,
  STICKER_SEASONS,
  STICKER_WEATHERS,
  isStickerMomentFace,
  stickerMomentDimensionOf,
  type StickerMomentFace,
  type StickerWeather,
} from '../types/sticker-moment';
import type { StickerCatalogueCore } from '../types/sticker-catalogue';
import {
  isStickerMomentNow,
  readStickerMoment,
  stickerHemisphereOf,
  stickerMomentNow,
  type StickerHemisphere,
  type StickerMomentReading,
} from '../utils/sticker-moment';

type Entry = { readonly id: string; readonly q?: unknown };

type Vectors = {
  readonly catalogue: readonly { readonly id: string; readonly q: StickerMomentFace }[];
  readonly readings: readonly {
    readonly _label: string;
    readonly input: { readonly at: string; readonly timeZone: string; readonly weather?: StickerWeather };
    readonly expected: StickerMomentReading;
  }[];
  readonly hemispheres: readonly { readonly timeZone: string; readonly expected: StickerHemisphere }[];
  readonly faces: readonly { readonly _label: string; readonly q: unknown; readonly valid: boolean }[];
  readonly now: readonly {
    readonly _label: string;
    readonly entries?: readonly Entry[];
    readonly reading: StickerMomentReading;
    readonly expected: readonly string[];
  }[];
};

const VECTORS = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'sticker-moment', 'sticker-moment.vectors.json'), 'utf8'),
) as Vectors;

const core = JSON.parse(
  readFileSync(join(__dirname, '..', '..', '..', 'apps', 'web', 'public', 'stickers', 'catalogue', 'core.json'), 'utf8'),
) as StickerCatalogueCore;

const reading = (overrides: Partial<StickerMomentReading> = {}): StickerMomentReading => ({
  jour: 2,
  heure: 8,
  moment: 'matin',
  mois: 12,
  saison: 'hiver',
  fete: '12-08',
  meteo: null,
  ...overrides,
});

describe('les vecteurs partagés (fixtures/sticker-moment), que Swift rejoue', () => {
  it('couvrent chaque dimension, les deux hémisphères et les faces refusées', () => {
    const dimensions = new Set(VECTORS.catalogue.map((entry) => stickerMomentDimensionOf(entry.q)));
    expect(dimensions).toEqual(new Set(STICKER_MOMENT_DIMENSIONS));
    expect(new Set(VECTORS.hemispheres.map((vector) => vector.expected))).toEqual(new Set(['nord', 'sud']));
    expect(VECTORS.faces.some((vector) => !vector.valid)).toBe(true);
    expect(VECTORS.readings.length).toBeGreaterThanOrEqual(12);
    expect(VECTORS.now.length).toBeGreaterThanOrEqual(6);
  });

  it.each(VECTORS.readings.map((vector) => [vector._label, vector] as const))('lecture : %s', (_label, vector) => {
    const { at, timeZone, weather } = vector.input;
    expect(readStickerMoment({ at: new Date(at), timeZone, weather: weather ?? null })).toEqual(vector.expected);
  });

  it.each(VECTORS.hemispheres.map((vector) => [vector.timeZone, vector.expected] as const))(
    'hémisphère de %s : %s',
    (timeZone, expected) => {
      expect(stickerHemisphereOf(timeZone)).toBe(expected);
    },
  );

  it.each(VECTORS.faces.map((vector) => [vector._label, vector] as const))('face : %s', (_label, vector) => {
    expect(isStickerMomentFace(vector.q)).toBe(vector.valid);
  });

  it.each(VECTORS.now.map((vector) => [vector._label, vector] as const))('maintenant : %s', (_label, vector) => {
    const entries = vector.entries ?? VECTORS.catalogue;
    expect(stickerMomentNow(entries, vector.reading).map((entry) => entry.id)).toEqual(vector.expected);
  });
});

describe('la matière du moment est dans le catalogue servi', () => {
  const faced = core.stickers.filter((entry) => entry.q !== undefined);

  it('les cinquante-huit faces des vecteurs sont celles de core.json, dans son ordre', () => {
    expect(faced.map((entry) => ({ id: entry.id, q: entry.q }))).toEqual(VECTORS.catalogue);
  });

  it('chaque face du catalogue est valide', () => {
    expect(faced.filter((entry) => !isStickerMomentFace(entry.q)).map((entry) => entry.id)).toEqual([]);
  });

  it('chaque jour, mois, saison et moment de la journée a sa face : le moment trouve toujours quelque chose', () => {
    const values = (dimension: string) =>
      new Set(faced.flatMap((entry) => Object.entries(entry.q ?? {}).flatMap(([key, value]) => (key === dimension ? [value] : []))));
    expect(values('jour')).toEqual(new Set([1, 2, 3, 4, 5, 6, 7]));
    expect(values('mois')).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
    expect(values('saison')).toEqual(new Set(STICKER_SEASONS));
    expect(values('moment')).toEqual(new Set(STICKER_MOMENTS_OF_DAY));
    expect(values('meteo')).toEqual(new Set(STICKER_WEATHERS));
  });
});

describe('le moment se lit sur une horloge injectée', () => {
  it('un mardi 8 h de décembre à Paris rend Mardi, Le matin, Huit heures pile, Décembre, Hiver', () => {
    const now = readStickerMoment({ at: new Date('2026-12-08T07:00:00Z'), timeZone: 'Europe/Paris', weather: null });
    expect(stickerMomentNow(core.stickers, now).map((entry) => entry.t)).toEqual([
      'Mardi',
      'Le matin',
      'Huit heures pile',
      'Décembre',
      'Hiver',
    ]);
  });

  it('un fuseau inconnu de l’appareil se lit en temps universel, dans l’hémisphère nord', () => {
    const now = readStickerMoment({ at: new Date('2026-12-08T07:00:00Z'), timeZone: 'Nulle/Part', weather: null });
    expect(now).toEqual(reading({ heure: 7, moment: 'aube' }));
  });

  it('une heure pile ne se propose qu’à moins d’une demi-heure d’elle', () => {
    const face: StickerMomentFace = { heure: 8 };
    expect(isStickerMomentNow(face, reading({ heure: 8 }))).toBe(true);
    expect(isStickerMomentNow(face, reading({ heure: 9 }))).toBe(false);
  });

  it('une face de météo ne se propose jamais sans météo connue', () => {
    expect(isStickerMomentNow({ meteo: 'pluie' }, reading())).toBe(false);
    expect(isStickerMomentNow({ meteo: 'pluie' }, reading({ meteo: 'pluie' }))).toBe(true);
  });
});
