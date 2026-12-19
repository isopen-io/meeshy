import { describe, expect, test } from 'bun:test';

import { GROUPING_THRESHOLD, groupPins, groupTap } from './unified-map-grouping';

/**
 * AU-DELÀ DE 30 ÉPINGLES DE PERSONNES À L'ÉCRAN (#22713, miroir de `LocationMapGrouping` d'iOS) : les voisines se
 * regroupent par case d'écran de 72 px en une pastille comptée ; la personne choisie ne se regroupe jamais ; sous le
 * seuil, rien ne change. Toucher une pastille rapproche la carte, ou ouvre sa première personne quand le groupe tient
 * en un point (moins de 100 m d'écart).
 */

/** Une épingle seule par case : 72 px d'écart, au centre de chaque case. */
const scattered = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `p${String(index).padStart(2, '0')}`, x: 36 + 72 * (index % 5), y: 36 + 72 * Math.floor(index / 5) }));

describe('le regroupement des épingles', () => {
  test('le seuil est de 30 : jusqu’à 30 épingles, aucune pastille, même serrées', () => {
    expect(GROUPING_THRESHOLD).toBe(30);
    const crowded = Array.from({ length: 30 }, (_, index) => ({ id: `p${index}`, x: 10, y: 10 }));
    const grouping = groupPins(crowded, new Set());
    expect(grouping.groups).toEqual([]);
    expect(grouping.singles).toHaveLength(30);
  });

  test('au-delà, les voisines d’une même case de 72 px forment un groupe posé à leur centre', () => {
    const pins = [...scattered(29), { id: 'zz-a', x: 400, y: 400 }, { id: 'zz-b', x: 420, y: 430 }];
    const grouping = groupPins(pins, new Set());
    expect(grouping.groups).toEqual([{ ids: ['zz-a', 'zz-b'], center: { x: 410, y: 415 } }]);
    expect(grouping.singles).toEqual(scattered(29).map((pin) => pin.id));
  });

  test('une épingle seule dans sa case reste une épingle', () => {
    const grouping = groupPins(scattered(31), new Set());
    expect(grouping.groups).toEqual([]);
    expect(grouping.singles).toHaveLength(31);
  });

  test('la personne choisie ne se regroupe jamais : elle reste une épingle, ses voisines se comptent sans elle', () => {
    const pins = [...scattered(28), { id: 'zz-a', x: 400, y: 400 }, { id: 'zz-b', x: 410, y: 410 }, { id: 'zz-c', x: 420, y: 420 }];
    const grouping = groupPins(pins, new Set(['zz-b']));
    expect(grouping.groups).toEqual([{ ids: ['zz-a', 'zz-c'], center: { x: 410, y: 410 } }]);
    expect(grouping.singles).toContain('zz-b');
  });

  test('l’ordre servi ne change rien : les membres et les groupes se rangent par identifiant', () => {
    const pins = [...scattered(29), { id: 'zz-b', x: 400, y: 400 }, { id: 'zz-a', x: 420, y: 430 }];
    expect(groupPins([...pins].reverse(), new Set()).groups).toEqual(groupPins(pins, new Set()).groups);
    expect(groupPins(pins, new Set()).groups[0]?.ids).toEqual(['zz-a', 'zz-b']);
  });
});

describe('toucher une pastille', () => {
  test('un groupe étalé sur 100 m ou plus : la carte s’en rapproche', () => {
    const members = [
      { id: 'b', point: { latitude: 48.85, longitude: 2.35 } },
      { id: 'a', point: { latitude: 48.851, longitude: 2.35 } },
    ];
    expect(groupTap(members)).toEqual({ kind: 'zoom', ids: ['a', 'b'] });
  });

  test('un groupe qui tient en un point (moins de 100 m) : sa première personne s’ouvre, aucun rapprochement ne le séparerait', () => {
    const members = [
      { id: 'b', point: { latitude: 48.85, longitude: 2.35 } },
      { id: 'a', point: { latitude: 48.8501, longitude: 2.3501 } },
    ];
    expect(groupTap(members)).toEqual({ kind: 'select', id: 'a' });
  });
});
