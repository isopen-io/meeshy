import { beforeAll, describe, expect, test } from 'bun:test';

import { decodeSharedLocation } from '@/lib/api/shared-locations';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';

import { formatDistance } from '@/lib/map/publications';

import { arrivalWords, shownArrival } from './arrival';
import { remainingWords } from './position-card';
import { createSharedLocationsStore } from './shared-locations-live';

/**
 * « JUSQU'À L'ARRIVÉE », LU PAR LE WEB (#24711, suite de #24706) — la passerelle sert `arrival: { arrivesAt,
 * remainingMeters }` au seul lecteur exact. Le web le décode sans rien fabriquer, ne le dit que tant que la position
 * qui le porte est fraîche, et un événement qui ne le porte plus l'EFFACE (baisse de précision, fin de trajet).
 */

const NOW = Date.parse('2026-12-19T10:00:00.000Z');
const iso = (minutesFromNow: number): string => new Date(NOW + minutesFromNow * 60_000).toISOString();

const wire = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  userId: 'u-awa',
  latitude: 48.85,
  longitude: 2.35,
  precision: 'exact',
  radiusMeters: 0,
  updatedAt: iso(-1),
  expiresAt: iso(60),
  ...extra,
});

beforeAll(async () => {
  await loadCirclesCatalog('fr');
});

describe('decodeSharedLocation — arrival', () => {
  test('une arrivée lisible traverse telle que servie', () => {
    expect(decodeSharedLocation(wire({ arrival: { arrivesAt: iso(12), remainingMeters: 2400 } }))?.arrival).toEqual({ arrivesAt: iso(12), remainingMeters: 2400 });
  });

  test('absente, illisible ou négative : rien n’est dit, la position reste', () => {
    const cases: readonly unknown[] = [undefined, null, 'bientôt', { arrivesAt: 'demain', remainingMeters: 10 }, { arrivesAt: iso(3), remainingMeters: -10 }, { arrivesAt: iso(3) }, { arrivesAt: iso(3), remainingMeters: Number.NaN }];
    for (const arrival of cases) {
      const decoded = decodeSharedLocation(wire({ arrival }));
      expect(decoded?.userId).toBe('u-awa');
      expect(decoded !== null && 'arrival' in decoded).toBe(false);
    }
  });

  test('seuls les deux champs servis traversent', () => {
    expect(decodeSharedLocation(wire({ arrival: { arrivesAt: iso(5), remainingMeters: 300, destination: { latitude: 1, longitude: 2 } } }))?.arrival).toEqual({ arrivesAt: iso(5), remainingMeters: 300 });
  });
});

describe('shownArrival', () => {
  test('les minutes restantes, la minute entamée comptée, et les mètres servis', () => {
    expect(shownArrival({ arrival: { arrivesAt: iso(11.5), remainingMeters: 2400 }, updatedAt: iso(-1), now: NOW })).toEqual({ minutes: 12, meters: 2400 });
  });

  test('l’heure passée se dit « arrive », jamais un temps négatif', () => {
    expect(shownArrival({ arrival: { arrivesAt: iso(-2), remainingMeters: 40 }, updatedAt: iso(-1), now: NOW })).toEqual({ minutes: 0, meters: 40 });
  });

  test('une position vieille de plus de cinq minutes ne dit plus d’heure d’arrivée', () => {
    expect(shownArrival({ arrival: { arrivesAt: iso(12), remainingMeters: 2400 }, updatedAt: iso(-6), now: NOW })).toBeNull();
  });

  test('sans arrivée servie, rien', () => {
    expect(shownArrival({ arrival: undefined, updatedAt: iso(-1), now: NOW })).toBeNull();
  });
});

/* Les unités viennent d'`Intl` (espaces insécables, unité étroite) : l'attendu se compose avec les mêmes formateurs que le reste de la fiche. */
describe('arrivalWords', () => {
  test('« Arrive dans 12 min · 2,4 km » et la pastille courte de l’épingle', () => {
    const words = arrivalWords('fr', { minutes: 12, meters: 2400 });
    expect(words.text).toBe(`Arrive dans ${remainingWords('fr', 12)} · ${formatDistance('fr', 2400)}`);
    expect(words.text).toContain('2,4');
    expect(words.caption).toBe(remainingWords('fr', 12));
  });

  test('à l’heure passée : « Arrive · 40 m »', () => {
    const words = arrivalWords('fr', { minutes: 0, meters: 40 });
    expect(words.text).toBe(`Arrive · ${formatDistance('fr', 40)}`);
    expect(words.caption).toBe('Arrive');
  });
});

describe('le direct efface l’arrivée qu’il ne porte plus', () => {
  test('un share-changed sans arrival remplace, jamais ne fusionne', () => {
    const store = createSharedLocationsStore({ now: () => NOW });
    const first = decodeSharedLocation(wire({ arrival: { arrivesAt: iso(12), remainingMeters: 2400 } }));
    const next = decodeSharedLocation(wire({ precision: 'neighborhood', radiusMeters: 500, updatedAt: iso(0) }));
    if (first === null || next === null) throw new Error('décodage');
    store.getState().receive(first);
    expect(store.getState().byUser['u-awa']?.arrival).toBeDefined();
    store.getState().receive(next);
    expect(store.getState().byUser['u-awa']?.arrival).toBeUndefined();
  });
});
