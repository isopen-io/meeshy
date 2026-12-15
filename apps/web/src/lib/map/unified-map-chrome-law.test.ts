import { describe, expect, test } from 'bun:test';

import { CHROME_FADE_IN_MS, CHROME_FADE_OUT_MS, CHROME_PARTS, chromeFadeMs, chromePresence, MAP_DENSITY, mapSituation, PLACE_TITLE_FADE_MS, type ChromePart, type MapSituation } from './unified-map-chrome-law';

const row = (part: ChromePart, moving = false): Readonly<Record<MapSituation, string>> => ({
  rest: chromePresence({ part, situation: 'rest', moving }),
  personCard: chromePresence({ part, situation: 'personCard', moving }),
  selfCard: chromePresence({ part, situation: 'selfCard', moving }),
  zone: chromePresence({ part, situation: 'zone', moving }),
  search: chromePresence({ part, situation: 'search', moving }),
});

describe('la situation de la carte (#24074, miroir de UnifiedMapSituation d’iOS)', () => {
  test('priorité : recherche, fiche d’une personne, zone, ma fiche, repos', () => {
    expect(mapSituation({ showsCards: true, showsSelfCard: true, zoneOpen: true, searching: true })).toBe('search');
    expect(mapSituation({ showsCards: true, showsSelfCard: true, zoneOpen: true, searching: false })).toBe('personCard');
    expect(mapSituation({ showsCards: false, showsSelfCard: true, zoneOpen: true, searching: false })).toBe('zone');
    expect(mapSituation({ showsCards: false, showsSelfCard: true, zoneOpen: false, searching: false })).toBe('selfCard');
    expect(mapSituation({ showsCards: false, showsSelfCard: false, zoneOpen: false, searching: false })).toBe('rest');
  });
});

describe('quelle pièce se montre', () => {
  test('le titre, la sortie et les bannières sont toujours là, geste compris', () => {
    (['placeTitle', 'closeButton', 'notices'] as const).forEach((part) => {
      expect(Object.values(row(part))).toEqual(['shown', 'shown', 'shown', 'shown', 'shown']);
      expect(Object.values(row(part, true))).toEqual(['shown', 'shown', 'shown', 'shown', 'shown']);
    });
  });

  test('le tableau état → visible d’iOS', () => {
    expect(row('viewersCapsule')).toEqual({ rest: 'shown', personCard: 'shown', selfCard: 'absent', zone: 'shown', search: 'absent' });
    expect(row('kindChips')).toEqual({ rest: 'shown', personCard: 'absent', selfCard: 'shown', zone: 'shown', search: 'absent' });
    expect(row('rail')).toEqual({ rest: 'shown', personCard: 'absent', selfCard: 'shown', zone: 'absent', search: 'absent' });
    expect(row('modeButton')).toEqual({ rest: 'shown', personCard: 'absent', selfCard: 'shown', zone: 'absent', search: 'absent' });
    (['styleButton', 'locateButton'] as const).forEach((part) => {
      expect(row(part)).toEqual({ rest: 'shown', personCard: 'shown', selfCard: 'shown', zone: 'shown', search: 'absent' });
    });
  });

  test('le web : la loupe se retire devant une fiche d’une personne, le zoom reste partout (seul moyen de zoomer à la souris)', () => {
    expect(row('searchButton')).toEqual({ rest: 'shown', personCard: 'absent', selfCard: 'shown', zone: 'shown', search: 'shown' });
    expect(row('zoomButtons')).toEqual({ rest: 'shown', personCard: 'shown', selfCard: 'shown', zone: 'shown', search: 'shown' });
  });

  test('pendant le geste, ce qui se montrait s’estompe à sa place ; ce qui est absent le reste', () => {
    expect(row('viewersCapsule', true)).toEqual({ rest: 'faded', personCard: 'faded', selfCard: 'absent', zone: 'faded', search: 'absent' });
    expect(row('zoomButtons', true)).toEqual({ rest: 'faded', personCard: 'faded', selfCard: 'faded', zone: 'faded', search: 'faded' });
    expect(CHROME_PARTS.filter((part) => chromePresence({ part, situation: 'rest', moving: true }) === 'shown')).toEqual(['placeTitle', 'closeButton', 'notices']);
  });

  test('les durées : 120 ms à l’aller, 220 ms au retour, 200 ms pour un titre qui change', () => {
    expect(CHROME_FADE_OUT_MS).toBe(120);
    expect(CHROME_FADE_IN_MS).toBe(220);
    expect(chromeFadeMs('faded')).toBe(120);
    expect(chromeFadeMs('shown')).toBe(220);
    expect(PLACE_TITLE_FADE_MS).toBe(200);
  });
});

describe('la densité : le dessin rapetisse, la cible reste à 44', () => {
  test('les mesures d’iOS', () => {
    expect(MAP_DENSITY).toEqual({ chromeButton: 36, chromeGlyph: 18, actionDisc: 36, actionLabel: 11, actionMinHeight: 56, cardAvatar: 40, cardBadge: 22, personRowHeight: 52, rowAvatar: 36, cardSpacing: 8, cardPadding: 12, target: 44 });
  });
});
