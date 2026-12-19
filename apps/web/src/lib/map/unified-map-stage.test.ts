import { describe, expect, test } from 'bun:test';

import type { SafeStorage } from '@/lib/storage';
import { MAP_AT_PARAM, MAP_FOCUS_PARAM, mapOpeningOf, mapPlaceHref, mapPublicationsHref } from '@/lib/shared-locations/map-person';

import { ALL_PUBLICATION_KINDS, zoneAt, zonePins } from './publications';
import { ESRI_ATTRIBUTION, tileUrlOf } from './tiles';
import { createMapPreferences } from './unified-map-preferences';
import { mapNotices, toggleKind, viewersCount } from './unified-map-rules';

/**
 * LA CARTE UNIFIÉE PLEIN ÉCRAN, SES RÈGLES DE SCÈNE (#22651, iso `UnifiedMapNotices`, `UnifiedMapViewers`,
 * `UnifiedMapPreferences`, `UnifiedMapViewModel.toggle` d'iOS) : les bannières par couche, la capsule « qui me voit »,
 * le filtre des types, les fonds de carte, ce qui se retient d'une ouverture à l'autre et l'adresse de la carte.
 */

describe('les puces de type, légende et filtre', () => {
  test('éteindre un type le retire ; le rallumer le remet', () => {
    const off = toggleKind(ALL_PUBLICATION_KINDS, 'REEL');
    expect([...off].sort()).toEqual(['POST', 'STATUS', 'STORY']);
    expect([...toggleKind(off, 'REEL')].sort()).toEqual(['POST', 'REEL', 'STATUS', 'STORY']);
  });

  test('le dernier type allumé ne s’éteint pas : la carte ne se vide jamais par le filtre', () => {
    const only = new Set(['STORY'] as const);
    expect([...toggleKind(only, 'STORY')]).toEqual(['STORY']);
  });
});

describe('le filtre gouverne aussi les zones', () => {
  const cells = [
    { cellLat: 48, cellLng: 2, count: 7, byType: { POST: 2, REEL: 4, STORY: 1 } },
    { cellLat: 48, cellLng: 3, count: 2, byType: { POST: 0, REEL: 2, STORY: 0 } },
    { cellLat: 49, cellLng: 2, count: 1 },
  ];

  test('une épingle de zone compte les types allumés seulement ; une zone sans rien d’allumé n’en a pas', () => {
    expect(zonePins(cells, new Set(['POST', 'STORY'] as const)).map((pin) => pin.count)).toEqual([3]);
    expect(zonePins(cells).map((pin) => pin.count)).toEqual([7, 2, null]);
  });

  test('toucher une zone dont les types sont éteints n’ouvre rien', () => {
    expect(zoneAt({ latitude: 48, longitude: 3 }, cells, 1, new Set(['POST'] as const))).toBeNull();
    expect(zoneAt({ latitude: 48, longitude: 3 }, cells, 1)?.cellLng).toBe(3);
  });
});

describe('les bannières par couche (planche E2 à E4)', () => {
  test('hors ligne, UNE bannière le dit ; les échecs qui en découlent ne s’y ajoutent pas', () => {
    expect(mapNotices({ offline: true, peopleFailed: true, publicationsFailed: true, locationRefused: false })).toEqual([{ kind: 'offline' }]);
  });

  test('une couche en échec est nommée seule, l’autre reste', () => {
    expect(mapNotices({ offline: false, peopleFailed: false, publicationsFailed: true, locationRefused: false })).toEqual([{ kind: 'layerFailed', layer: 'publications' }]);
    expect(mapNotices({ offline: false, peopleFailed: true, publicationsFailed: true, locationRefused: false })).toEqual([
      { kind: 'layerFailed', layer: 'people' },
      { kind: 'layerFailed', layer: 'publications' },
    ]);
  });

  test('ma position refusée s’ajoute, hors ligne ou non ; rien à dire, aucune bannière (#21420)', () => {
    expect(mapNotices({ offline: true, peopleFailed: false, publicationsFailed: false, locationRefused: true })).toEqual([{ kind: 'offline' }, { kind: 'locationRefused' }]);
    expect(mapNotices({ offline: false, peopleFailed: false, publicationsFailed: false, locationRefused: false })).toEqual([]);
  });
});

describe('« N personnes voient ta position »', () => {
  test('la capsule ne paraît que si quelqu’un me voit', () => {
    expect(viewersCount(0)).toBeNull();
    expect(viewersCount(3)).toBe(3);
  });
});

describe('les fonds de carte', () => {
  test('le plan : les tuiles OpenStreetMap', () => {
    expect(tileUrlOf('standard', { z: 12, x: 2074, y: 1409 })).toBe('https://tile.openstreetmap.org/12/2074/1409.png');
  });

  test('le satellite : l’imagerie Esri qu’Android sert déjà, ligne avant colonne', () => {
    expect(tileUrlOf('satellite', { z: 12, x: 2074, y: 1409 })).toBe('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/12/1409/2074');
    expect(ESRI_ATTRIBUTION).toBe('© Esri, Maxar');
  });
});

describe('ce que la carte retient d’une ouverture à l’autre', () => {
  const memory = (): SafeStorage & { readonly entries: Map<string, string> } => {
    const entries = new Map<string, string>();
    return { entries, getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => void entries.set(key, value), removeItem: (key) => void entries.delete(key) };
  };
  const refusing: SafeStorage = {
    getItem: () => {
      throw new Error('refusé');
    },
    setItem: () => {
      throw new Error('refusé');
    },
    removeItem: () => undefined,
  };

  test('sans rien de retenu : la densité et le plan', () => {
    expect(createMapPreferences(memory()).read()).toEqual({ mode: 'density', style: 'standard' });
  });

  test('le mode et le fond choisis reviennent à l’ouverture suivante', () => {
    const storage = memory();
    const first = createMapPreferences(storage);
    first.writeMode('list');
    first.writeStyle('satellite');
    expect(createMapPreferences(storage).read()).toEqual({ mode: 'list', style: 'satellite' });
  });

  test('une valeur illisible, ou un fond que le web ne peint pas, revient au défaut', () => {
    const storage = memory();
    storage.setItem('meeshy.map.mode', 'globe');
    storage.setItem('meeshy.map.style', 'relief');
    expect(createMapPreferences(storage).read()).toEqual({ mode: 'density', style: 'standard' });
  });

  test('un stockage qui refuse ne casse rien : les défauts, et l’écriture se tait', () => {
    const preferences = createMapPreferences(refusing);
    expect(preferences.read()).toEqual({ mode: 'density', style: 'standard' });
    expect(() => preferences.writeMode('pins')).not.toThrow();
  });
});

describe('l’adresse de la carte', () => {
  const search = (query: string) => new URLSearchParams(query);

  test('la porte du Feed ouvre la carte côté publications', () => {
    expect(mapPublicationsHref()).toBe(`/positions?${MAP_FOCUS_PARAM}=publications`);
    expect(mapOpeningOf(search('focus=publications'))).toEqual({ entry: { kind: 'feed' }, at: null, opensSharing: false });
  });

  test('un lieu ouvre la carte côté publications, posée sur lui', () => {
    expect(mapPlaceHref({ latitude: 48.8566, longitude: 2.3522 })).toBe(`/positions?${MAP_AT_PARAM}=48.8566%2C2.3522`);
    expect(mapOpeningOf(search('at=48.8566,2.3522'))).toEqual({ entry: { kind: 'place' }, at: { latitude: 48.8566, longitude: 2.3522 }, opensSharing: false });
  });

  test('un lieu illisible est ignoré : la carte s’ouvre comme depuis Chats', () => {
    expect(mapOpeningOf(search('at=nord,sud'))).toEqual({ entry: { kind: 'chats' }, at: null, opensSharing: false });
    expect(mapOpeningOf(search('at=91,0'))).toEqual({ entry: { kind: 'chats' }, at: null, opensSharing: false });
  });

  test('les adresses d’avant gardent leur sens : une personne, ma position, ou Chats', () => {
    expect(mapOpeningOf(search('person=u1'))).toEqual({ entry: { kind: 'person', id: 'u1' }, at: null, opensSharing: false });
    expect(mapOpeningOf(search('share=1'))).toEqual({ entry: { kind: 'chats' }, at: null, opensSharing: true });
    expect(mapOpeningOf(search(''))).toEqual({ entry: { kind: 'chats' }, at: null, opensSharing: false });
  });
});
