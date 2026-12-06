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
    expect(decodeNearbyPublication({ id: 'a', type: 'STATUS', createdAt: 'x', geoPoint: { coordinates: [0, 0] } })).toBeNull();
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
