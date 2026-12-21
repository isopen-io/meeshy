import { describe, expect, test } from 'bun:test';

import { bringOffered, cardOverflow, cardRowMetrics, cardSignalsOpen, mountedAround, personTrace, RAIL_ME, railEntries, railHandle, remainingMinutes, settledIndex, shownMotion } from './unified-map-people';

/**
 * LE RAIL ET LA RANGÉE DE FICHES (#22652, miroir de `UnifiedMapRailModel`, `UnifiedMapCardRow` et
 * `UnifiedMapPersonCardModel` d'iOS) : moi d'abord, puis les personnes dans l'ordre du rail, puis, estompés, les
 * partages qui viennent de finir ; des fiches de même largeur dont les voisines dépassent, la fiche arrêtée au centre ;
 * et sur chaque fiche, seulement ce que le lien ouvre.
 */

describe('le rail', () => {
  test('moi, puis les personnes dans l’ordre du rail, puis les partages finis qui ne partagent plus', () => {
    expect(railEntries({ rail: ['awa', 'leo'], ended: ['sofia', 'leo'], selected: 'leo' })).toEqual([
      { id: RAIL_ME, kind: 'me', selected: false },
      { id: 'awa', kind: 'person', selected: false },
      { id: 'leo', kind: 'person', selected: true },
      { id: 'sofia', kind: 'ended', selected: false },
    ]);
  });

  test('replié côté publications, il garde le premier avatar et le nombre des autres', () => {
    expect(railHandle(['awa', 'leo', 'mina'])).toEqual({ leadId: 'awa', others: 2 });
    expect(railHandle([])).toEqual({ leadId: null, others: 0 });
  });
});

describe('la rangée de fiches', () => {
  test('toutes de même largeur, centrées, les voisines dépassant des bords', () => {
    expect(cardRowMetrics(390)).toEqual({ cardWidth: 310, spacing: 12, inset: 40 });
    expect(cardRowMetrics(1_200)).toEqual({ cardWidth: 420, spacing: 12, inset: 390 });
  });

  test('la fiche la plus proche du centre s’arrête ; un rebond en bout de rangée reste sur la fiche du bout', () => {
    const metrics = cardRowMetrics(390);
    expect(settledIndex({ scrolled: 0, metrics, count: 3 })).toBe(0);
    expect(settledIndex({ scrolled: 322 * 1.4, metrics, count: 3 })).toBe(1);
    expect(settledIndex({ scrolled: 5_000, metrics, count: 3 })).toBe(2);
    expect(settledIndex({ scrolled: -80, metrics, count: 3 })).toBe(0);
    expect(settledIndex({ scrolled: 0, metrics, count: 0 })).toBeNull();
  });

  test('seules la fiche centrée et ses voisines sont montées', () => {
    expect([...mountedAround({ selected: 'leo', rail: ['awa', 'leo', 'mina', 'ines'] })].sort()).toEqual(['awa', 'leo', 'mina']);
    expect([...mountedAround({ selected: 'zoe', rail: ['awa', 'leo', 'mina'] })].sort()).toEqual(['awa', 'leo']);
    expect(mountedAround({ selected: null, rail: [] }).size).toBe(0);
  });
});

describe('ce que la fiche dit', () => {
  const now = Date.parse('2026-12-07T10:00:00Z');

  test('le déplacement servi ne se dit que frais (cinq minutes) et dessiné (immobile ne se dit pas)', () => {
    expect(shownMotion({ motion: 'cycling', updatedAt: '2026-12-07T09:57:00Z', now })).toBe('cycling');
    expect(shownMotion({ motion: 'cycling', updatedAt: '2026-12-07T09:54:00Z', now })).toBeNull();
    expect(shownMotion({ motion: 'stationary', updatedAt: '2026-12-07T09:59:00Z', now })).toBeNull();
    expect(shownMotion({ motion: undefined, updatedAt: '2026-12-07T09:59:00Z', now })).toBeNull();
  });

  test('le temps restant du partage, rien s’il est échu', () => {
    expect(remainingMinutes({ expiresAt: '2026-12-07T10:42:00Z', now })).toBe(42);
    expect(remainingMinutes({ expiresAt: '2026-12-07T09:59:00Z', now })).toBeNull();
  });

  test('la batterie et l’écoute ne se montrent qu’à partir de Proche ; un cercle non servi n’ouvre rien', () => {
    expect(cardSignalsOpen('FRIEND')).toEqual({ battery: false, listening: false });
    expect(cardSignalsOpen('CLOSE')).toEqual({ battery: true, listening: true });
    expect(cardSignalsOpen(undefined)).toEqual({ battery: false, listening: false });
  });
});

describe('derrière ⋯', () => {
  test('un Ami : partager la mienne, prolonger s’il peut le demander, « Tu vas bien ? » et « Dispo pour un appel ? » — l’itinéraire est le lien de la distance (#24044, #25271)', () => {
    expect(cardOverflow({ circle: 'FRIEND', offline: false, sharesMineByDefault: false, canAskExtend: true })).toEqual(['shareMine', 'askExtend', 'askWellbeing', 'askCall']);
  });

  test('un Sang : relever sa batterie s’ajoute ; ma position déjà partagée d’office retire « partager la mienne »', () => {
    expect(cardOverflow({ circle: 'BLOOD', offline: false, sharesMineByDefault: true, canAskExtend: false })).toEqual(['pullBattery', 'askWellbeing', 'askCall']);
  });

  test('« Tu vas bien ? » suit le Bring, « Dispo pour un appel ? » la dispo d’appel : sous Ami, ni l’un ni l’autre (#25271)', () => {
    expect(cardOverflow({ circle: 'ACQUAINTANCE', offline: false, sharesMineByDefault: true, canAskExtend: false })).toEqual([]);
    expect(cardOverflow({ circle: undefined, offline: false, sharesMineByDefault: true, canAskExtend: false })).toEqual([]);
  });

  test('hors ligne, rien qui parte au réseau : le partage reste', () => {
    expect(cardOverflow({ circle: 'BLOOD', offline: true, sharesMineByDefault: false, canAskExtend: true })).toEqual(['shareMine']);
  });

  test('rien d’offert : rien derrière ⋯', () => {
    expect(cardOverflow({ circle: 'FRIEND', offline: true, sharesMineByDefault: true, canAskExtend: true })).toEqual([]);
  });
});

describe('le trait de moi à la personne choisie (#22711, miroir de `UnifiedMapPersonTrace`)', () => {
  const me = { latitude: 48.85, longitude: 2.35 };
  const exact = { latitude: 48.86, longitude: 2.36, precision: 'exact' as const };

  test('de ma position à la sienne telle que servie, la distance calculée sur l’appareil', () => {
    const trace = personTrace({ person: exact, me });
    expect(trace?.from).toEqual(me);
    expect(trace?.to).toEqual({ latitude: 48.86, longitude: 2.36 });
    expect(trace?.meters).toBeGreaterThan(1_300);
    expect(trace?.meters).toBeLessThan(1_360);
  });

  test('sans ma position, ou sans personne choisie, aucun trait', () => {
    expect(personTrace({ person: exact, me: null })).toBeNull();
    expect(personTrace({ person: null, me })).toBeNull();
  });

  test('un partage flou n’a pas de trait : un chemin vers un point arrondi le ferait passer pour exact', () => {
    expect(personTrace({ person: { ...exact, precision: 'neighborhood' }, me })).toBeNull();
    expect(personTrace({ person: { ...exact, precision: 'city' }, me })).toBeNull();
  });
});

describe('Bring sur la fiche (#22711, miroir de `UnifiedMapCardBring.isShown`)', () => {
  const open = { available: true, perDay: 3, remainingToday: 2, resetsAt: null };

  test('servi et disponible : offert ; illimité (Atome) : offert', () => {
    expect(bringOffered({ availability: open, ringing: false })).toBe(true);
    expect(bringOffered({ availability: { ...open, perDay: null, remainingToday: null }, ringing: false })).toBe(true);
  });

  test('épuisé : absent, sauf pendant que le Bring envoyé sonne encore', () => {
    expect(bringOffered({ availability: { ...open, remainingToday: 0 }, ringing: false })).toBe(false);
    expect(bringOffered({ availability: { ...open, remainingToday: 0 }, ringing: true })).toBe(true);
  });

  test('non servi, ou fermé par la passerelle : absent, sans cadenas', () => {
    expect(bringOffered({ availability: null, ringing: false })).toBe(false);
    expect(bringOffered({ availability: { ...open, available: false }, ringing: true })).toBe(false);
  });
});
