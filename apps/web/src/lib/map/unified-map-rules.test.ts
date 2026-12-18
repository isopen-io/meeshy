import { describe, expect, test } from 'bun:test';

import type { NearbyDensityCell } from '@meeshy/shared/types/nearby-density';

import { densityPaint, densityPeak, dominantKind } from './publications';
import {
  entryFocus,
  entrySelectedPersonId,
  focusAfter,
  layerOpacities,
  mapStyleOf,
  nextMapStyle,
  nextPublicationMode,
  offeredPersonActions,
  railNeighbor,
  railOrder,
  railExpanded,
  resolveDistance,
  WEB_MAP_STYLES,
  zonePeopleOrder,
  type RailPlacement,
  type ZonePerson,
} from './unified-map-rules';

/**
 * LA CARTE UNIFIÉE, SES RÈGLES (#22650, miroir de `UnifiedMapRules.swift` et de ses témoins
 * `UnifiedMapRulesTests.swift`, planche `docs/product/carte-unifiee-vue-finale.html`) : une seule carte porte la
 * densité des publications par type et les amis localisés. Des règles pures : quelle couche a le focus, dans quel
 * ordre le rail range les personnes, qui vient au balayage, quelle distance se dit, quelles actions le lien ouvre,
 * comment une cellule de densité se teinte.
 */

const person = (id: string, circle: RailPlacement['circle'], distanceMeters: number | null = null): RailPlacement => ({ id, circle, distanceMeters });

describe('le focus selon l’entrée', () => {
  test('le bouton de Chats ouvre les amis, celui de Feed les publications', () => {
    expect(entryFocus({ kind: 'chats' })).toBe('friends');
    expect(entryFocus({ kind: 'feed' })).toBe('publications');
    expect(entryFocus({ kind: 'person', id: 'awa' })).toBe('friends');
    expect(entryFocus({ kind: 'place' })).toBe('publications');
  });

  test('seule l’entrée par une personne arrive avec quelqu’un de choisi', () => {
    expect(entrySelectedPersonId({ kind: 'person', id: 'awa' })).toBe('awa');
    expect(entrySelectedPersonId({ kind: 'chats' })).toBeNull();
    expect(entrySelectedPersonId({ kind: 'feed' })).toBeNull();
  });
});

describe('les couches et le toucher', () => {
  test('la densité s’atténue côté amis, sans disparaître ; pleine côté publications', () => {
    expect(layerOpacities({ focus: 'publications', locatedPeople: 3 }).density).toBe(1);
    expect(layerOpacities({ focus: 'friends', locatedPeople: 3 }).density).toBe(0.3);
  });

  test('sans ami localisé, la densité reste pleine même côté amis', () => {
    expect(layerOpacities({ focus: 'friends', locatedPeople: 0 }).density).toBe(1);
  });

  test('les épingles d’amis s’atténuent côté publications (#22640), jamais à zéro', () => {
    expect(layerOpacities({ focus: 'friends', locatedPeople: 2 }).people).toBe(1);
    expect(layerOpacities({ focus: 'publications', locatedPeople: 2 }).people).toBe(0.55);
  });

  test('le rail n’est déplié que côté amis', () => {
    expect(railExpanded('friends')).toBe(true);
    expect(railExpanded('publications')).toBe(false);
  });

  test('toucher une zone dense ou une publication passe côté publications ; un ami ou le rail, côté amis', () => {
    expect(focusAfter('friends', 'denseZone')).toBe('publications');
    expect(focusAfter('friends', 'publication')).toBe('publications');
    expect(focusAfter('publications', 'person')).toBe('friends');
    expect(focusAfter('publications', 'rail')).toBe('friends');
  });

  test('toucher la carte à vide ne change pas le focus', () => {
    expect(focusAfter('publications', 'emptyMap')).toBe('publications');
    expect(focusAfter('friends', 'emptyMap')).toBe('friends');
  });
});

describe('les boutons flottants', () => {
  test('le bouton d’affichage tourne : densité, épingles, liste, puis densité', () => {
    expect(nextPublicationMode('density')).toBe('pins');
    expect(nextPublicationMode('pins')).toBe('list');
    expect(nextPublicationMode('list')).toBe('density');
  });

  test('avec les trois fonds, le bouton tourne : plan, satellite, relief, puis plan', () => {
    const all = ['standard', 'satellite', 'relief'] as const;
    expect(nextMapStyle('standard', all)).toBe('satellite');
    expect(nextMapStyle('satellite', all)).toBe('relief');
    expect(nextMapStyle('relief', all)).toBe('standard');
  });

  test('le web ne propose que les fonds qu’il sait peindre : plan et satellite (le relief attend #22660)', () => {
    expect(WEB_MAP_STYLES).toEqual(['standard', 'satellite']);
    expect(nextMapStyle('standard', WEB_MAP_STYLES)).toBe('satellite');
    expect(nextMapStyle('satellite', WEB_MAP_STYLES)).toBe('standard');
  });

  test('un fond retenu qu’on ne reconnaît plus, ou qu’on ne sait pas peindre, revient au plan', () => {
    expect(mapStyleOf('satellite', WEB_MAP_STYLES)).toBe('satellite');
    expect(mapStyleOf('globe', WEB_MAP_STYLES)).toBe('standard');
    expect(mapStyleOf(null, WEB_MAP_STYLES)).toBe('standard');
    expect(mapStyleOf('relief', WEB_MAP_STYLES)).toBe('standard');
  });
});

describe('l’ordre du rail', () => {
  test('avec ma position, le rail va du plus près au plus loin, les distances inconnues à la fin', () => {
    const order = railOrder({
      people: [person('tariq', 'FRIEND', 8_000), person('ines', 'CLOSE'), person('awa', 'CLOSE', 1_200), person('mina', 'BLOOD', 4_800)],
      names: {},
    });
    expect(order).toEqual(['awa', 'mina', 'tariq', 'ines']);
  });

  test('sans ma position, le rail se range par cercle (Sang, Proche, Ami) puis par nom, sans casse ni accent', () => {
    const order = railOrder({
      people: [person('u1', 'FRIEND'), person('u2', 'CLOSE'), person('u3', 'BLOOD'), person('u4', 'CLOSE'), person('u5', undefined)],
      names: { u1: 'Tariq', u2: 'Inès', u3: 'Mina', u4: 'awa', u5: 'Zoé' },
    });
    expect(order).toEqual(['u3', 'u4', 'u2', 'u1', 'u5']);
  });

  test('balayer passe à la personne suivante ou précédente dans l’ordre du rail', () => {
    const rail = ['awa', 'leo', 'mina'];
    expect(railNeighbor({ selected: 'leo', rail, direction: 'next' })).toBe('mina');
    expect(railNeighbor({ selected: 'leo', rail, direction: 'previous' })).toBe('awa');
  });

  test('en bout de rail la fiche résiste : pas de boucle', () => {
    const rail = ['awa', 'leo', 'mina'];
    expect(railNeighbor({ selected: 'mina', rail, direction: 'next' })).toBeNull();
    expect(railNeighbor({ selected: 'awa', rail, direction: 'previous' })).toBeNull();
  });

  test('une personne sortie du rail (partage fini) rend la main à la première ; un rail vide ne rend personne', () => {
    expect(railNeighbor({ selected: 'sofia', rail: ['awa', 'leo'], direction: 'next' })).toBe('awa');
    expect(railNeighbor({ selected: 'sofia', rail: ['awa', 'leo'], direction: 'previous' })).toBe('awa');
    expect(railNeighbor({ selected: null, rail: ['awa', 'leo'], direction: 'next' })).toBe('awa');
    expect(railNeighbor({ selected: 'awa', rail: [], direction: 'next' })).toBeNull();
  });
});

describe('les personnes autour d’une zone', () => {
  const zone = { latitude: 48.87, longitude: 2.365 };
  const located = (id: string, circle: ZonePerson['circle'], latitude: number): ZonePerson => ({ id, circle, point: { latitude, longitude: 2.365 } });

  test('la liste d’une zone range un cercle de la personne la plus proche de la ZONE à la plus éloignée', () => {
    const people = [located('ines', 'CLOSE', 48.89), located('awa', 'CLOSE', 48.873), located('mina', 'BLOOD', 48.8701), located('leo', 'FRIEND', 48.8705)];
    expect(zonePeopleOrder({ people, zone, circle: 'CLOSE' })).toEqual(['awa', 'ines']);
    expect(zonePeopleOrder({ people, zone, circle: 'BLOOD' })).toEqual(['mina']);
    expect(zonePeopleOrder({ people, zone, circle: 'FRIEND' })).toEqual(['leo']);
  });

  test('un cercle sans personne localisée rend une liste vide ; un cercle non servi n’entre dans aucun', () => {
    const people = [located('awa', 'CLOSE', 48.873), located('zoe', undefined, 48.8701)];
    expect(zonePeopleOrder({ people, zone, circle: 'BLOOD' })).toEqual([]);
    expect(zonePeopleOrder({ people, zone, circle: 'CLOSE' })).toEqual(['awa']);
  });
});

describe('la distance qui se dit sur la fiche', () => {
  const me = { latitude: 48.8566, longitude: 2.3522 };

  test('un partage exact donne la distance et les minutes à pied', () => {
    const distance = resolveDistance({ from: me, to: { latitude: 48.8666, longitude: 2.3522 }, precision: 'exact' });
    expect(distance.kind).toBe('exact');
    if (distance.kind !== 'exact') return;
    expect(distance.meters).toBeGreaterThan(1_050);
    expect(distance.meters).toBeLessThan(1_170);
    expect(distance.walkingMinutes).toBe(14);
  });

  test('au-delà de quinze kilomètres, aucune durée à pied ne se dit', () => {
    const distance = resolveDistance({ from: me, to: { latitude: 49.0566, longitude: 2.3522 }, precision: 'exact' });
    expect(distance.kind === 'exact' && distance.walkingMinutes).toBeNull();
  });

  test('un partage au quartier ne dit qu’« à environ », au kilomètre, jamais sous la maille', () => {
    expect(resolveDistance({ from: me, to: { latitude: 48.9366, longitude: 2.3522 }, precision: 'neighborhood' })).toEqual({ kind: 'approximate', meters: 9_000 });
    expect(resolveDistance({ from: me, to: { latitude: 48.8576, longitude: 2.3522 }, precision: 'neighborhood' })).toEqual({ kind: 'approximate', meters: 1_000 });
  });

  test('un partage à la ville s’arrondit à la dizaine de kilomètres', () => {
    expect(resolveDistance({ from: me, to: { latitude: 49.0566, longitude: 2.3522 }, precision: 'city' })).toEqual({ kind: 'approximate', meters: 20_000 });
  });

  test('sans ma position, aucune distance ne s’invente', () => {
    expect(resolveDistance({ from: null, to: { latitude: 48.86, longitude: 2.35 }, precision: 'exact' })).toEqual({ kind: 'unknown' });
  });
});

describe('les actions selon le lien', () => {
  test('un Ami : appeler, écrire, Bring ; pas de talkie', () => {
    expect(offeredPersonActions({ circle: 'FRIEND', offline: false, bringAvailable: true })).toEqual(['call', 'write', 'bring']);
  });

  test('un Proche et un Sang : le talkie s’ajoute', () => {
    expect(offeredPersonActions({ circle: 'CLOSE', offline: false, bringAvailable: true })).toEqual(['call', 'write', 'talkie', 'bring']);
    expect(offeredPersonActions({ circle: 'BLOOD', offline: false, bringAvailable: true })).toEqual(['call', 'write', 'talkie', 'bring']);
  });

  test('un Bring que la passerelle ne sert pas (quota épuisé, réception coupée) est absent', () => {
    expect(offeredPersonActions({ circle: 'CLOSE', offline: false, bringAvailable: false })).toEqual(['call', 'write', 'talkie']);
  });

  test('un cercle non servi n’ouvre que ce qui ne dépend pas du cercle', () => {
    expect(offeredPersonActions({ circle: undefined, offline: false, bringAvailable: true })).toEqual(['call', 'write']);
  });

  test('hors ligne, seul écrire reste : il part en file', () => {
    expect(offeredPersonActions({ circle: 'BLOOD', offline: true, bringAvailable: true })).toEqual(['write']);
  });
});

describe('la densité par type allumé', () => {
  const ALL = new Set(['POST', 'REEL', 'STORY', 'STATUS'] as const);
  const cell = (byType: { readonly POST: number; readonly REEL: number; readonly STORY: number } | undefined, count = 10): NearbyDensityCell =>
    byType === undefined ? { cellLat: 48.86, cellLng: 2.35, count } : { cellLat: 48.86, cellLng: 2.35, count, byType };

  test('une cellule mêlée se teinte à la part de chaque type', () => {
    expect(densityPaint(cell({ POST: 2, REEL: 6, STORY: 2 }), 10, ALL)).toEqual({ kind: 'typed', shares: { POST: 0.2, REEL: 0.6, STORY: 0.2, STATUS: 0 }, intensity: 1 });
  });

  test('un type éteint sort du mélange et de l’intensité', () => {
    expect(densityPaint(cell({ POST: 2, REEL: 6, STORY: 2 }), 4, new Set(['STORY'] as const))).toEqual({ kind: 'typed', shares: { POST: 0, REEL: 0, STORY: 1, STATUS: 0 }, intensity: 0.5 });
  });

  test('une cellule qui n’a plus rien d’allumé ne se peint pas', () => {
    expect(densityPaint(cell({ POST: 0, REEL: 6, STORY: 0 }), 4, new Set(['STORY'] as const))).toBeNull();
  });

  test('sous le seuil, la cellule est neutre : ni type ni compte ; elle se retire dès qu’un filtre est posé', () => {
    expect(densityPaint(cell(undefined, 1), 10, ALL)).toEqual({ kind: 'neutral' });
    expect(densityPaint(cell(undefined, 1), 10, new Set(['STORY', 'REEL'] as const))).toBeNull();
  });

  test('le pic se mesure sur les types allumés seulement', () => {
    const cells = [cell({ POST: 9, REEL: 0, STORY: 1 }), cell({ POST: 0, REEL: 0, STORY: 4 }), cell(undefined, 1)];
    expect(densityPeak(cells, ALL)).toBe(10);
    expect(densityPeak(cells, new Set(['STORY'] as const))).toBe(4);
  });

  test('sans filtre, tous les types sont allumés (rétrocompatible)', () => {
    expect(densityPeak([cell({ POST: 9, REEL: 0, STORY: 1 })])).toBe(10);
    expect(densityPaint(cell(undefined, 1), 10)).toEqual({ kind: 'neutral' });
  });

  test('une zone se nomme par son type dominant ; à égalité ou sous le seuil, elle est mêlée', () => {
    expect(dominantKind(cell({ POST: 2, REEL: 6, STORY: 2 }), ALL)).toBe('REEL');
    expect(dominantKind(cell({ POST: 3, REEL: 3, STORY: 0 }), ALL)).toBeNull();
    expect(dominantKind(cell(undefined, 1), ALL)).toBeNull();
    expect(dominantKind(cell({ POST: 2, REEL: 6, STORY: 2 }), new Set(['POST', 'STORY'] as const))).toBeNull();
    expect(dominantKind(cell({ POST: 3, REEL: 6, STORY: 2 }), new Set(['POST', 'STORY'] as const))).toBe('POST');
  });
});
