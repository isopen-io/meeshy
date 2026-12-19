import { describe, expect, test } from 'bun:test';

import type { HttpRequest, HttpTransport } from './http';
import { decodeNearbyDensityCell, decodeNearbyPublication, loadNearbyDensity, loadNearbyPublications, nearbyRequestFrame } from './nearby-publications';

/**
 * LES PUBLICATIONS PROCHES, CÔTÉ PORT (#21566) — `GET social/posts?scope=nearby` (le successeur de
 * l'alias déprécié `/posts/nearby`) et `GET /posts/nearby/density`. Tolérant et fermé : une ligne
 * illisible se saute, le point se lit dans l'ordre GeoJSON `[lng, lat]`, jamais à l'envers.
 */

const transportOf = (data: unknown, seen: HttpRequest[] = []): HttpTransport =>
  ({
    request: async (request: HttpRequest) => {
      seen.push(request);
      return { ok: true, status: 200, data };
    },
  }) as unknown as HttpTransport;

describe('une publication proche', () => {
  test('se pose au point consenti, lu [lng, lat]', () => {
    const decoded = decodeNearbyPublication({ id: 'a1', type: 'REEL', createdAt: '2026-12-01T00:00:00.000Z', geoPoint: { type: 'Point', coordinates: [2.35, 48.85] }, distanceMeters: 120 });
    expect(decoded?.kind).toBe('REEL');
    expect(decoded?.point).toEqual({ latitude: 48.85, longitude: 2.35 });
    expect(decoded?.distanceMeters).toBe(120);
  });

  test('`geoSource` et `originCity` : la ville d’origine se lit, absent veut dire LIEU (spec 2026-12-06)', () => {
    const row = { id: 'a1', type: 'POST', createdAt: '2026-12-01T00:00:00.000Z', geoPoint: { type: 'Point', coordinates: [2.3, 48.9] } };
    expect(decodeNearbyPublication({ ...row, geoSource: 'ORIGIN', originCity: ' Courbevoie ' })).toMatchObject({ geoSource: 'ORIGIN', originCity: 'Courbevoie' });
    expect(decodeNearbyPublication(row)).toMatchObject({ geoSource: 'PLACE', originCity: null });
    expect(decodeNearbyPublication({ ...row, geoSource: 'AILLEURS' })?.geoSource).toBe('PLACE');
  });

  test('sans point lisible, ou d’un type que la carte ne peint pas, elle ne se pose pas', () => {
    expect(decodeNearbyPublication({ id: 'a', type: 'POST', createdAt: 'x' })).toBeNull();
    expect(decodeNearbyPublication({ id: 'a', type: 'AUTRE', createdAt: 'x', geoPoint: { coordinates: [0, 0] } })).toBeNull();
    expect(decodeNearbyPublication({ id: 'a', type: 'POST', createdAt: 'x', geoPoint: { coordinates: [200, 0] } })).toBeNull();
  });
});

describe('une cellule de densité', () => {
  test('sous le seuil, sans types : une présence, peinte neutre', () => {
    expect(decodeNearbyDensityCell({ cellLat: 1, cellLng: 2, count: 1 })).toEqual({ cellLat: 1, cellLng: 2, count: 1 });
  });

  test('au seuil, ses types', () => {
    expect(decodeNearbyDensityCell({ cellLat: 1, cellLng: 2, count: 5, byType: { POST: 3, REEL: 2 } })).toEqual({ cellLat: 1, cellLng: 2, count: 5, byType: { POST: 3, REEL: 2, STORY: 0 } });
  });

  test('illisible : sautée', () => {
    expect(decodeNearbyDensityCell({ cellLat: 'x', cellLng: 2, count: 1 })).toBeNull();
  });

  test('les humeurs comptées quand la passerelle les sert ; absentes d’une passerelle d’avant, elles restent inconnues (#24047)', () => {
    expect(decodeNearbyDensityCell({ cellLat: 1, cellLng: 2, count: 5, byType: { POST: 3, REEL: 0, STORY: 0, STATUS: 2 } })?.byType).toEqual({ POST: 3, REEL: 0, STORY: 0, STATUS: 2 });
    expect('STATUS' in (decodeNearbyDensityCell({ cellLat: 1, cellLng: 2, count: 5, byType: { POST: 3 } })?.byType ?? {})).toBe(false);
  });
});

describe('une humeur sur la carte (#24047)', () => {
  test('un STATUS se pose comme les autres types', () => {
    expect(decodeNearbyPublication({ id: 's1', type: 'STATUS', createdAt: 'x', moodEmoji: '🌤️', geoPoint: { coordinates: [2.35, 48.85] } })).toMatchObject({ id: 's1', kind: 'STATUS', point: { latitude: 48.85, longitude: 2.35 } });
  });
});

describe('trouver une publication (#24047)', () => {
  const row = (id: string, content: string) => ({ id, type: 'POST', createdAt: 'x', content, geoPoint: { coordinates: [2, 48] } });
  const frame = { latitude: 48, longitude: 2, radiusKm: 4 };

  test('la recherche part en `q` ; sans recherche, aucun `q`', async () => {
    const seen: HttpRequest[] = [];
    await loadNearbyPublications({ source: 'gateway', transport: transportOf([], seen), frame, q: 'marché de noël' });
    await loadNearbyPublications({ source: 'gateway', transport: transportOf([], seen), frame });
    expect(new URLSearchParams(seen[0]?.path.split('?')[1]).get('q')).toBe('marché de noël');
    expect(seen[1]?.path).not.toContain('q=');
  });

  test('une passerelle d’avant ignore `q` et rend tout : ce que le port remet correspond quand même à la recherche', async () => {
    const result = await loadNearbyPublications({ source: 'gateway', transport: transportOf([row('a', 'Le marché ouvre'), row('b', 'Rien à voir')]), frame, q: 'marché' });
    expect(result.ok && result.data.map((item) => item.id)).toEqual(['a']);
  });

  test('un `id` = un repère : la même publication servie deux fois ne se pose qu’une fois', async () => {
    const result = await loadNearbyPublications({ source: 'gateway', transport: transportOf([row('a', 'un'), row('b', 'deux'), row('a', 'un')]), frame });
    expect(result.ok && result.data.map((item) => item.id)).toEqual(['a', 'b']);
  });

  test('en démonstration, la recherche filtre le corpus', async () => {
    const deps = { source: 'fixtures', transport: transportOf([]), frame: { latitude: 48.8566, longitude: 2.3522, radiusKm: 16 } } as const;
    const all = await loadNearbyPublications(deps);
    const found = await loadNearbyPublications({ ...deps, q: 'reunión' });
    if (!all.ok || !found.ok) throw new Error('attendu servi');
    expect(found.data.map((item) => item.id)).toEqual(['post-text-rank2']);
    expect(all.data.length).toBeGreaterThan(found.data.length);
  });
});

describe('les requêtes', () => {
  test('le cadre demandé est quantifié : un micro-déplacement garde la même clé', () => {
    const a = nearbyRequestFrame({ latitude: 48.85312, longitude: 2.35011 }, 3.2);
    const b = nearbyRequestFrame({ latitude: 48.85341, longitude: 2.35049 }, 3.4);
    expect(a).toEqual(b);
    expect(a.radiusKm).toBe(4);
  });

  test('la page des publications part par le scope nearby, la ligne illisible se saute', async () => {
    const seen: HttpRequest[] = [];
    const result = await loadNearbyPublications({
      source: 'gateway',
      transport: transportOf([{ id: 'a', type: 'POST', createdAt: 'x', geoPoint: { coordinates: [2, 48] } }, { id: 'b' }], seen),
      frame: { latitude: 48, longitude: 2, radiusKm: 4 },
    });
    expect(result.ok && result.data.map((item) => item.id)).toEqual(['a']);
    expect(seen[0]?.path).toContain('scope=nearby');
    expect(seen[0]?.path).toContain('radiusKm=4');
  });

  test('la densité demande la maille du rayon', async () => {
    const seen: HttpRequest[] = [];
    const result = await loadNearbyDensity({ source: 'gateway', transport: transportOf([{ cellLat: 1, cellLng: 2, count: 1 }], seen), frame: { latitude: 48, longitude: 2, radiusKm: 32 } });
    expect(result.ok && result.data.length).toBe(1);
    expect(seen[0]?.path).toContain('/posts/nearby/density?');
    expect(seen[0]?.path).toContain('cellSizeKm=10');
  });
});
