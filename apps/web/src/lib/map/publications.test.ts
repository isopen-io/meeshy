import { describe, expect, test } from 'bun:test';

import {
  ALL_PUBLICATION_KINDS,
  DEFAULT_PUBLICATION_MODE,
  densityCellSize,
  densityHaloBackground,
  densityPaint,
  densityPeak,
  diffusionStops,
  DENSITY_REACH_IN_CELLS,
  formatDistance,
  loadsPublications,
  paintedZones,
  publicationHref,
  publicationsNearestFirst,
  showsDensity,
  showsPublicationPins,
  showsZonePins,
  zoneAt,
  zoneFrame,
  zonePins,
  zonePublications,
  viewRadiusKm,
  type MapPublication,
  originZones,
  placePublications,
} from './publications';

/**
 * LA COUCHE DES PUBLICATIONS DE LA CARTE (#21566, iso `UnifiedMapPublicationPins`,
 * `UnifiedMapDensityDiffusion`, `UnifiedMapDensity` d'iOS, commit 8af4d076cb).
 */

const publication = (id: string, latitude: number, longitude: number, kind: MapPublication['kind'] = 'POST'): MapPublication => ({
  id,
  kind,
  point: { latitude, longitude },
  distanceMeters: null,
  post: { id, type: kind, createdAt: '2026-12-01T00:00:00.000Z' },
  geoSource: 'PLACE',
  originCity: null,
});

describe('quand les épingles de publication se montrent', () => {
  test('le mode par défaut est la densité', () => {
    expect(DEFAULT_PUBLICATION_MODE).toBe('density');
  });

  test('vue serrée (≤ 5 km) en densité : les épingles paraissent PAR-DESSUS la densité', () => {
    expect(showsPublicationPins('density', 5)).toBe(true);
    expect(showsDensity('density')).toBe(true);
    expect(loadsPublications('density', 5)).toBe(true);
  });

  test('vue large (> 5 km) en densité : la nappe seule, aucune épingle, aucune page demandée', () => {
    expect(showsPublicationPins('density', 5.01)).toBe(false);
    expect(showsZonePins('density', 5.01)).toBe(false);
    expect(loadsPublications('density', 5.01)).toBe(false);
  });

  test('mode épingles (#21599) : jamais de nappe ; une à une jusqu’à 5 km, une par zone au-delà', () => {
    expect(showsDensity('pins')).toBe(false);
    expect(showsPublicationPins('pins', 2)).toBe(true);
    expect(showsZonePins('pins', 2)).toBe(false);
    expect(showsPublicationPins('pins', 12)).toBe(false);
    expect(showsZonePins('pins', 12)).toBe(true);
    expect(loadsPublications('pins', 12)).toBe(false);
  });

  test('mode liste (#21600) : jamais d’épingle, et les publications du cadre se demandent à TOUTE échelle', () => {
    expect(showsPublicationPins('list', 1)).toBe(false);
    expect(showsZonePins('list', 900)).toBe(false);
    expect(showsDensity('list')).toBe(true);
    expect(loadsPublications('list', 1)).toBe(true);
    expect(loadsPublications('list', 9_000)).toBe(true);
  });
});

describe('les épingles de zone (#21599)', () => {
  test('une par cellule peinte, avec le nombre de ses publications, de la plus fournie à la moins fournie', () => {
    const pins = zonePins([
      { cellLat: 1, cellLng: 1, count: 2, byType: { POST: 2, REEL: 0, STORY: 0 } },
      { cellLat: 2, cellLng: 2, count: 1 },
      { cellLat: 3, cellLng: 3, count: 9, byType: { POST: 1, REEL: 4, STORY: 3 } },
      { cellLat: 4, cellLng: 4, count: 2, byType: { POST: 0, REEL: 0, STORY: 0 } },
    ]);
    expect(pins.map((pin) => [pin.cell.cellLat, pin.count])).toEqual([
      [3, 8],
      [1, 2],
      [2, null],
    ]);
  });
});

describe('les zones peintes en liste (#21626)', () => {
  test('la plus fournie d’abord, sans compte en dernier, type éteint exclu, neutre inclus', () => {
    const zones = paintedZones(
      [
        { cellLat: 1, cellLng: 1, count: 2, byType: { POST: 2, REEL: 0, STORY: 0 } },
        { cellLat: 2, cellLng: 2, count: 1 },
        { cellLat: 3, cellLng: 3, count: 9, byType: { POST: 1, REEL: 4, STORY: 3 } },
        { cellLat: 4, cellLng: 4, count: 2, byType: { POST: 0, REEL: 0, STORY: 0 } },
        { cellLat: 5, cellLng: 5, count: 3, byType: { POST: 0, REEL: 0, STORY: 0, STATUS: 3 } },
      ],
      ALL_PUBLICATION_KINDS,
    );
    expect(zones.map((zone) => [zone.cell.cellLat, zone.count])).toEqual([
      [3, 8],
      [5, 3],
      [1, 2],
      [2, null],
    ]);
    expect(zones[0]?.counts).toEqual({ POST: 1, REEL: 4, STORY: 3, STATUS: 0 });
    expect(zones[1]?.counts).toEqual({ POST: 0, REEL: 0, STORY: 0, STATUS: 3 });
    expect(zones[3]?.counts).toBeNull();
  });

  test('un type éteint ne compte pas, et une zone servie sans types se retire dès qu’un filtre est posé', () => {
    const zones = paintedZones(
      [
        { cellLat: 1, cellLng: 1, count: 11, byType: { POST: 1, REEL: 10, STORY: 0 } },
        { cellLat: 2, cellLng: 2, count: 10, byType: { POST: 0, REEL: 10, STORY: 0 } },
        { cellLat: 3, cellLng: 3, count: 1 },
      ],
      new Set(['POST'] as const),
    );
    expect(zones.map((zone) => [zone.cell.cellLat, zone.count])).toEqual([[1, 1]]);
    expect(zones[0]?.counts).toEqual({ POST: 1, REEL: 0, STORY: 0, STATUS: 0 });
  });

  test('à égalité, l’ordre servi ; les zones sans compte gardent le leur, en dernier', () => {
    const zones = paintedZones(
      [
        { cellLat: 10, cellLng: 10, count: 1 },
        { cellLat: 11, cellLng: 11, count: 4, byType: { POST: 2, REEL: 2, STORY: 0 } },
        { cellLat: 12, cellLng: 12, count: 4, byType: { POST: 4, REEL: 0, STORY: 0 } },
        { cellLat: 13, cellLng: 13, count: 1 },
      ],
      ALL_PUBLICATION_KINDS,
    );
    expect(zones.map((zone) => [zone.cell.cellLat, zone.count])).toEqual([
      [11, 4],
      [12, 4],
      [10, null],
      [13, null],
    ]);
    expect(zones[2]?.counts).toBeNull();
    expect(zones[3]?.counts).toBeNull();
  });

  test('aucune cellule peinte : aucune zone inventée', () => {
    expect(paintedZones([], ALL_PUBLICATION_KINDS)).toEqual([]);
    expect(paintedZones([{ cellLat: 1, cellLng: 1, count: 2, byType: { POST: 0, REEL: 0, STORY: 0 } }], ALL_PUBLICATION_KINDS)).toEqual([]);
  });
});

describe('une zone touchée (#21598)', () => {
  const cell = { cellLat: 48.85, cellLng: 2.35, count: 1 };

  test('toute cellule peinte s’ouvre, même servie sans compte', () => {
    const cells = [cell];
    expect(zoneAt({ latitude: 48.852, longitude: 2.348 }, cells, 0.01)).toEqual(cell);
    expect(zoneAt({ latitude: 48.87, longitude: 2.35 }, cells, 0.01)).toBeNull();
  });

  test('une cellule que rien ne peint ne s’ouvre pas', () => {
    expect(zoneAt({ latitude: 48.85, longitude: 2.35 }, [{ ...cell, count: 2, byType: { POST: 0, REEL: 0, STORY: 0 } }], 0.01)).toBeNull();
  });

  test('elle se demande sur un cadre qui couvre sa cellule, et ne liste que ce qui tombe DEDANS, du plus proche au plus loin', () => {
    const zone = { cell, degrees: 0.01 };
    const frame = zoneFrame(zone);
    expect(frame.latitude).toBe(48.85);
    expect(frame.longitude).toBe(2.35);
    expect(frame.radiusKm).toBeGreaterThan(0.78);
    const listed = zonePublications([publication('dedans-loin', 48.854, 2.35), publication('dehors', 48.86, 2.35), publication('dedans-pres', 48.8501, 2.35)], zone);
    expect(listed.map((row) => row.id)).toEqual(['dedans-pres', 'dedans-loin']);
  });
});

describe('le rayon de la vue', () => {
  test('la moitié de la plus grande étendue visible, en kilomètres', () => {
    const radius = viewRadiusKm({ center: { latitude: 0, longitude: 0 }, zoom: 12, width: 256, height: 128 });
    expect(radius).toBeGreaterThan(4.5);
    expect(radius).toBeLessThan(5.5);
  });

  test('une ville vue de près reste sous le seuil des épingles, un pays non', () => {
    expect(viewRadiusKm({ center: { latitude: 48.85, longitude: 2.35 }, zoom: 14, width: 360, height: 480 })).toBeLessThanOrEqual(5);
    expect(viewRadiusKm({ center: { latitude: 48.85, longitude: 2.35 }, zoom: 6, width: 360, height: 480 })).toBeGreaterThan(5);
  });
});

describe('la maille de densité, calée sur ce que la passerelle sait servir', () => {
  test('quartier jusqu’à 5 km, ville jusqu’à 50 km, région au-delà', () => {
    expect(densityCellSize(5)).toEqual({ km: 1, degrees: 0.01 });
    expect(densityCellSize(50)).toEqual({ km: 10, degrees: 0.1 });
    expect(densityCellSize(51)).toEqual({ km: 100, degrees: 1 });
  });
});

describe('le dégradé diffus d’une zone', () => {
  test('le cœur garde sa teinte, la portée reste sous la cellule', () => {
    expect(DENSITY_REACH_IN_CELLS).toBe(0.75);
    expect(diffusionStops(0.8)).toEqual([
      { at: 0, alpha: 0.8 },
      { at: 0.4, alpha: 0.8 * 0.92 },
      { at: 0.75, alpha: 0.8 * 0.45 },
      { at: 1, alpha: 0 },
    ]);
  });

  test('une cellule sous le seuil (sans types) se peint en gris neutre', () => {
    const paint = densityPaint({ cellLat: 1, cellLng: 2, count: 1 }, 10)!;
    expect(paint).toEqual({ kind: 'neutral' });
    expect(densityHaloBackground(paint)).toContain('var(--map-publication-neutral)');
    expect(densityHaloBackground(paint)).not.toContain('--map-publication-post');
  });

  test('une cellule typée mêle ses types et se fait plus vive qu’une zone moins fournie', () => {
    const cells = [
      { cellLat: 0, cellLng: 0, count: 10, byType: { POST: 10, REEL: 0, STORY: 0 } },
      { cellLat: 0, cellLng: 1, count: 4, byType: { POST: 2, REEL: 2, STORY: 0 } },
    ];
    const peak = densityPeak(cells);
    expect(peak).toBe(10);
    const full = densityPaint(cells[0]!, peak)!;
    const half = densityPaint(cells[1]!, peak)!;
    expect(full).toEqual({ kind: 'typed', shares: { POST: 1, REEL: 0, STORY: 0, STATUS: 0 }, intensity: 1 });
    expect(half).toEqual({ kind: 'typed', shares: { POST: 0.5, REEL: 0.5, STORY: 0, STATUS: 0 }, intensity: 0.4 });
    expect(densityHaloBackground(full)).toContain('var(--map-publication-post)');
    expect(densityHaloBackground(half)).toContain('var(--map-publication-reel)');
    expect(densityHaloBackground(full)).toMatch(/^radial-gradient\(closest-side, /);
  });
});

describe('la liste des publications du cadre', () => {
  test('de la plus proche du centre de la vue à la plus lointaine, chacune avec sa distance', () => {
    const rows = publicationsNearestFirst([publication('far', 48.9, 2.35), publication('near', 48.851, 2.35), publication('mid', 48.86, 2.35)], { latitude: 48.85, longitude: 2.35 });
    expect(rows.map((row) => row.id)).toEqual(['near', 'mid', 'far']);
    expect(rows[0]!.distanceMeters).toBeGreaterThan(100);
    expect(rows[0]!.distanceMeters).toBeLessThan(120);
  });

  test('chaque publication s’ouvre à son adresse : réel, story, publication', () => {
    expect(publicationHref(publication('a', 0, 0, 'REEL'))).toBe('/reel/a');
    expect(publicationHref(publication('b', 0, 0, 'STORY'))).toBe('/story/b');
    expect(publicationHref(publication('c', 0, 0, 'POST'))).toBe('/post/c');
  });

  test('une humeur s’ouvre à son adresse, et se compte dans la nappe comme un type de plus (#24047)', () => {
    expect(publicationHref(publication('d', 0, 0, 'STATUS'))).toBe('/mood/d');
    const cell = { cellLat: 0, cellLng: 0, count: 4, byType: { POST: 1, REEL: 0, STORY: 0, STATUS: 3 } };
    expect(densityPeak([cell])).toBe(4);
    expect(densityPaint(cell, 4, new Set(['STATUS'] as const))).toMatchObject({ kind: 'typed', shares: { STATUS: 1 } });
    expect(zonePins([cell], new Set(['POST'] as const))[0]?.count).toBe(1);
  });

  test('une cellule d’une passerelle d’avant, sans compte d’humeurs : rien ne s’invente', () => {
    const cell = { cellLat: 0, cellLng: 0, count: 4, byType: { POST: 1, REEL: 0, STORY: 0 } };
    expect(densityPeak([cell])).toBe(1);
    expect(densityPaint(cell, 1, new Set(['STATUS'] as const))).toBeNull();
  });
});

describe('la distance d’une ligne', () => {
  test('en mètres sous le kilomètre, arrondie à la dizaine ; en kilomètres au-delà', () => {
    expect(formatDistance('en', 114)).toBe('110 m');
    expect(formatDistance('en', 2_340)).toBe('2.3 km');
    expect(formatDistance('en', 23_400)).toBe('23 km');
  });
});

describe('le LIEU et la VILLE d’origine (spec 2026-12-06)', () => {
  const origin = (id: string, latitude: number, longitude: number, city: string | null): MapPublication => ({ ...publication(id, latitude, longitude), geoSource: 'ORIGIN', originCity: city });

  test('les épingles précises ne portent que les publications plantées à leur lieu', () => {
    const items = [publication('p1', 48.85, 2.35), origin('o1', 48.9, 2.3, 'Courbevoie')];
    expect(placePublications(items).map((item) => item.id)).toEqual(['p1']);
  });

  test('les publications d’une même ville se regroupent en UNE zone, libellée par sa ville', () => {
    const zones = originZones([origin('o1', 48.9, 2.3, null), publication('p1', 48.85, 2.35), origin('o2', 48.9, 2.3, 'Courbevoie'), origin('o3', 45.8, 4.8, 'Lyon')]);
    expect(zones.map((zone) => [zone.city, zone.publications.map((item) => item.id)])).toEqual([
      ['Courbevoie', ['o1', 'o2']],
      ['Lyon', ['o3']],
    ]);
  });
});
