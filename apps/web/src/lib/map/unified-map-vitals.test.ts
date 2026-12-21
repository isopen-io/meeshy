import { beforeAll, describe, expect, test } from 'bun:test';

import type { RelationLevel } from '@meeshy/shared/types/relation';

import { loadCallAvailabilityCatalog } from '@/lib/i18n-call-availability-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadStepsCatalog } from '@/lib/i18n-steps-catalog';
import { loadUnwellCatalog } from '@/lib/i18n-unwell-catalog';

import { shownVitals, vitalShown, vitalSpoken, type ServedVitals } from './unified-map-vitals';

/**
 * CE QUE VIT UNE PERSONNE, SUR SA PLAQUE (#25271, iso `UnifiedMapCardVitals` d'iOS #25267) : le malaise d'abord, puis la
 * disponibilité pour un appel, les pas du jour, et la dernière présence — chacun seulement servi, seulement sous le
 * cercle qui l'ouvre, seulement tant qu'il vit. Rien ne se fabrique : ni zéro pas, ni « vu il y a » sans date servie,
 * ni « vu il y a » à côté du point vert.
 */

const NOW = Date.parse('2026-12-21T15:00:00Z');
const UTC = { timeZone: 'UTC' } as const;

const served = (overrides: Partial<ServedVitals> = {}): ServedVitals => ({
  unwell: { since: '2026-12-21T14:10:00Z', expiresAt: '2026-12-21T20:00:00Z' },
  callAvailability: { until: '2026-12-21T18:30:00Z' },
  activity: { steps: 6_400, expiresAt: '2026-12-22T23:59:00Z' },
  presence: 'offline',
  lastActiveAt: '2026-12-21T14:48:00Z',
  ...overrides,
});

const kinds = (circle: RelationLevel | undefined, vitals: ServedVitals = served()) => shownVitals({ circle, served: vitals, now: NOW }).map((vital) => vital.kind);

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadCirclesCatalog('fr'), loadUnwellCatalog('fr'), loadCallAvailabilityCatalog('fr'), loadStepsCatalog('fr')]);
});

describe('ce qui se montre, et dans quel ordre', () => {
  test('sous un Sang, tout ce qui est servi, le malaise en tête', () => {
    expect(kinds('BLOOD')).toEqual(['unwell', 'callAvailable', 'steps', 'lastSeen']);
  });

  test('le cercle ferme ce qu’il n’ouvre pas, même resté en cache : un Ami ne voit ni le malaise ni les pas', () => {
    expect(kinds('FRIEND')).toEqual(['callAvailable', 'lastSeen']);
    expect(kinds('ACQUAINTANCE')).toEqual(['lastSeen']);
    expect(kinds(undefined)).toEqual(['lastSeen']);
  });

  test('rien d’échu : un malaise expiré, une dispo passée, un jour de pas fini ne se disent plus', () => {
    const expired = served({
      unwell: { since: '2026-12-21T08:00:00Z', expiresAt: '2026-12-21T14:59:00Z' },
      callAvailability: { until: '2026-12-21T14:30:00Z' },
      activity: { steps: 6_400, expiresAt: '2026-12-21T15:30:00Z' },
    });
    expect(kinds('BLOOD', expired)).toEqual(['lastSeen']);
  });

  test('jamais zéro pas', () => {
    expect(kinds('BLOOD', served({ activity: { steps: 0, expiresAt: '2026-12-22T23:59:00Z' } }))).not.toContain('steps');
  });

  test('« vu il y a » ne se dit que d’une date SERVIE, jamais à côté du point vert, jamais d’une date à venir', () => {
    expect(kinds('BLOOD', served({ lastActiveAt: null }))).not.toContain('lastSeen');
    expect(kinds('BLOOD', served({ presence: 'online' }))).not.toContain('lastSeen');
    expect(kinds('BLOOD', served({ lastActiveAt: '2026-12-21T15:05:00Z' }))).not.toContain('lastSeen');
    expect(kinds('BLOOD', served({ lastActiveAt: 'pas une date' }))).not.toContain('lastSeen');
  });

  test('rien de servi, rien à dire', () => {
    expect(shownVitals({ circle: 'BLOOD', served: {}, now: NOW })).toEqual([]);
  });
});

describe('ce que la plaque écrit, et ce que le lecteur d’écran dit', () => {
  const vitals = shownVitals({ circle: 'BLOOD', served: served(), now: NOW });
  const find = (kind: string) => vitals.find((vital) => vital.kind === kind) ?? null;

  test('une valeur courte après son glyphe', () => {
    const shown = (kind: string) => {
      const vital = find(kind);
      return vital === null ? null : vitalShown({ language: 'fr', vital, now: NOW, ...UTC });
    };
    expect(shown('unwell')).toBe('depuis 14:10');
    expect(shown('callAvailable')).toBe('jusqu’à 18:30');
    expect(shown('steps')?.replace(/\s/g, ' ')).toBe('6 400 pas');
    expect(shown('lastSeen')).toBe('il y a 12 min');
  });

  test('la phrase entière, la même qu’ailleurs dans l’app', () => {
    const spoken = (kind: string) => {
      const vital = find(kind);
      return vital === null ? null : vitalSpoken({ language: 'fr', vital, now: NOW, ...UTC });
    };
    expect(spoken('unwell')).toBe('Ne se sent pas bien depuis 14:10');
    expect(spoken('callAvailable')).toBe('Dispo pour un appel jusqu’à 18:30');
    expect(spoken('steps')?.replace(/\s/g, ' ')).toBe('6 400 pas aujourd’hui');
    expect(spoken('lastSeen')).toMatch(/^Vu il y a 12 minutes$/);
  });
});
