import { describe, expect, test } from 'bun:test';

import { loadBatterySnapshot } from './battery';
import type { HttpTransport } from './http';
import { loadNearbyDensity, loadNearbyPublications } from './nearby-publications';
import { loadSharedLocations } from './shared-locations';

const transport: HttpTransport = {
  request: () => {
    throw new Error('la démonstration ne touche pas le réseau');
  },
} as unknown as HttpTransport;
const deps = { source: 'fixtures', transport } as const;
const WORLD = { minLongitude: -180, minLatitude: -85, maxLongitude: 180, maxLatitude: 85 };
const PARIS = { latitude: 48.8566, longitude: 2.3522, radiusKm: 16 };

describe('le corpus de recette de la carte (#24044)', () => {
  test('trois personnes me partagent leur position, à trois précisions', async () => {
    const result = await loadSharedLocations({ ...deps, bbox: WORLD });
    if (!result.ok) throw new Error('attendu servi');
    expect(result.data.map((location) => location.userId)).toEqual(['u-amina', 'u-kwame', 'u-fatou']);
    expect(result.data.map((location) => location.precision)).toEqual(['exact', 'neighborhood', 'city']);
  });

  test('hors de l’emprise demandée, personne', async () => {
    const result = await loadSharedLocations({ ...deps, bbox: { minLongitude: -80, minLatitude: 30, maxLongitude: -70, maxLatitude: 45 } });
    expect(result).toEqual({ ok: true, data: [] });
  });

  test('une seule personne porte une batterie servie : les autres n’en reçoivent aucune', async () => {
    const result = await loadBatterySnapshot(deps);
    if (!result.ok) throw new Error('attendu servi');
    expect(result.data.map((state) => state.userId)).toEqual(['u-amina']);
  });

  test('des publications et leur densité autour de Paris', async () => {
    const publications = await loadNearbyPublications({ ...deps, frame: PARIS });
    const density = await loadNearbyDensity({ ...deps, frame: PARIS });
    if (!publications.ok || !density.ok) throw new Error('attendu servi');
    expect(publications.data.map((publication) => publication.kind)).toEqual(['POST', 'POST', 'REEL', 'STATUS']);
    expect(density.data.some((cell) => (cell.byType?.STATUS ?? 0) > 0)).toBe(true);
    expect(density.data.length).toBeGreaterThan(0);
  });

  test('loin de Paris, ni publication ni densité', async () => {
    const frame = { latitude: -33.9, longitude: 151.2, radiusKm: 16 };
    expect(await loadNearbyPublications({ ...deps, frame })).toEqual({ ok: true, data: [] });
    expect(await loadNearbyDensity({ ...deps, frame })).toEqual({ ok: true, data: [] });
  });
});
