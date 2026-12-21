import { describe, expect, test } from 'bun:test';

import type { MapPublication } from './publications';
import { selfSummary, zoneHeadline, zonePublicationsFromMe, zoneTabs } from './unified-map-zone';

/**
 * LA FEUILLE D'UNE ZONE ET MA FICHE (#22653, miroir de `UnifiedMapZoneSheetModel` et `UnifiedMapSelfCardModel`
 * d'iOS, décision #21420) : une zone se nomme par son type dominant, ses onglets ne montent que les cercles qui ont
 * quelqu'un autour d'elle, ses distances se disent depuis moi ; ma fiche résume à quelle précision au plus fin et
 * jusqu'à quand au plus tôt je suis vu, sans jamais dire « personne ».
 */

const ALL = new Set(['POST', 'REEL', 'STORY'] as const);

describe('le titre d’une zone', () => {
  test('« surtout des réels » quand un type domine ; mêlée à égalité ou sous le seuil', () => {
    expect(zoneHeadline({ cellLat: 1, cellLng: 2, count: 10, byType: { POST: 2, REEL: 6, STORY: 2 } }, ALL)).toEqual({ kind: 'mostly', of: 'REEL' });
    expect(zoneHeadline({ cellLat: 1, cellLng: 2, count: 6, byType: { POST: 3, REEL: 3, STORY: 0 } }, ALL)).toEqual({ kind: 'mixed' });
    expect(zoneHeadline({ cellLat: 1, cellLng: 2, count: 1 }, ALL)).toEqual({ kind: 'mixed' });
  });
});

describe('les onglets d’une zone', () => {
  test('les publications d’abord, puis seulement les cercles qui ont quelqu’un autour (#22641, #21420)', () => {
    expect(zoneTabs({ friends: [], close: ['awa'], blood: [] })).toEqual(['publications', 'close']);
    expect(zoneTabs({ friends: ['leo'], close: ['awa'], blood: ['mina'] })).toEqual(['publications', 'friends', 'close', 'blood']);
    expect(zoneTabs({ friends: [], close: [], blood: [] })).toEqual(['publications']);
  });
});

describe('les publications d’une zone', () => {
  const publication = (id: string, longitude: number): MapPublication =>
    ({ id, kind: 'POST', point: { latitude: 48.85, longitude }, distanceMeters: null, post: {} as MapPublication['post'], geoSource: 'PLACE', originCity: null }) as MapPublication;
  const zone = { cell: { cellLat: 48.85, cellLng: 2.35, count: 2 }, degrees: 0.01 };

  test('rangées de la plus proche du centre de la zone à la plus lointaine, la distance dite depuis MOI', () => {
    const rows = zonePublicationsFromMe({ publications: [publication('loin', 2.354), publication('pres', 2.3501)], zone, me: { latitude: 48.85, longitude: 2.36 }, enabled: ALL });
    expect(rows.map((row) => row.id)).toEqual(['pres', 'loin']);
    expect(Math.round(rows[0]?.distanceMeters ?? 0)).toBeGreaterThan(700);
  });

  test('sans ma position, aucune distance ne s’invente', () => {
    const rows = zonePublicationsFromMe({ publications: [publication('pres', 2.3501)], zone, me: null, enabled: ALL });
    expect(rows[0]?.distanceMeters).toBeNull();
  });

  test('un type éteint ne s’y liste pas', () => {
    expect(zonePublicationsFromMe({ publications: [publication('pres', 2.3501)], zone, me: null, enabled: new Set(['REEL'] as const) })).toEqual([]);
  });
});

describe('ma fiche, en résumé', () => {
  const NOW = Date.parse('2026-12-07T10:00:00Z');

  test('vu au plus fin et jusqu’au plus tôt ; personne ne me voit, rien n’est partagé', () => {
    const viewers = [
      { userId: 'a', name: 'Awa', avatar: undefined, precision: 'city' as const, until: NOW + 60 * 60_000 },
      { userId: 'b', name: 'Léo', avatar: undefined, precision: 'neighborhood' as const, until: NOW + 20 * 60_000 },
    ];
    expect(selfSummary(viewers)).toEqual({ shared: true, finestPrecision: 'neighborhood', soonestEnd: NOW + 20 * 60_000 });
    expect(selfSummary([])).toEqual({ shared: false, finestPrecision: null, soonestEnd: null });
  });
});
