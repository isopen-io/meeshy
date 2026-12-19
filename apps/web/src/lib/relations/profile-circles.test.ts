import { describe, expect, test } from 'bun:test';

import type { RelationLink } from '@/lib/api/relations';

import { PROFILE_CIRCLE_LEVELS, profileCirclesPhase, profileCirclesSummary } from './profile-circles';

/**
 * « MES CERCLES » SUR MA FICHE (#18593, jumelle web de #18590) — miroir de
 * `ProfileCirclesSummary` et `ProfileCirclesSection.phase` (iOS) : cinq
 * niveaux, leurs comptes SERVIS, ce qui attend ma réponse ; rien d'inventé.
 */

const link = (userId: string, effectiveLevel: RelationLink['effectiveLevel']): RelationLink => ({
  userId,
  effectiveLevel,
  grantedByMe: effectiveLevel,
  since: null,
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor: null,
});

describe('le résumé de mes cercles', () => {
  test('cinq niveaux, de Communauté à Sang — Public n’est pas un cercle', () => {
    expect(PROFILE_CIRCLE_LEVELS).toEqual(['COMMUNITY', 'ACQUAINTANCE', 'FRIEND', 'CLOSE', 'BLOOD']);
  });

  test('chaque niveau compte les liens à ce niveau effectif, zéro compris', () => {
    const summary = profileCirclesSummary({
      links: [link('a', 'FRIEND'), link('b', 'FRIEND'), link('c', 'BLOOD'), link('d', 'PUBLIC'), link('e', 'COMMUNITY')],
      pending: null,
    });
    expect(summary.entries.map((entry) => [entry.level, entry.count])).toEqual([
      ['COMMUNITY', 1],
      ['ACQUAINTANCE', 0],
      ['FRIEND', 2],
      ['CLOSE', 0],
      ['BLOOD', 1],
    ]);
    expect(summary.empty).toBe(false);
  });

  test('sans aucun lien, cinq zéros et la phrase d’orientation', () => {
    const summary = profileCirclesSummary({ links: [link('d', 'PUBLIC')], pending: null });
    expect(summary.entries.every((entry) => entry.count === 0)).toBe(true);
    expect(summary.empty).toBe(true);
  });

  test('les demandes qui attendent ma réponse se disent ; aucune, rien', () => {
    expect(profileCirclesSummary({ links: [], pending: { count: 2, more: false } }).pending).toBe('2');
    expect(profileCirclesSummary({ links: [], pending: { count: 20, more: true } }).pending).toBe('20+');
    expect(profileCirclesSummary({ links: [], pending: { count: 0, more: false } }).pending).toBeNull();
    expect(profileCirclesSummary({ links: [], pending: null }).pending).toBeNull();
  });
});

describe('ce que l’échelle peint', () => {
  test('des liens servis : les comptes, même hors ligne ou en échec de revalidation', () => {
    expect(profileCirclesPhase({ served: true, failed: true, online: false })).toBe('counts');
  });

  test('rien de servi encore : un chargement, jamais cinq zéros inventés', () => {
    expect(profileCirclesPhase({ served: false, failed: false, online: true })).toBe('loading');
  });

  test('rien de servi et la lecture a échoué : indisponible, hors ligne ou en erreur', () => {
    expect(profileCirclesPhase({ served: false, failed: true, online: true })).toBe('error');
    expect(profileCirclesPhase({ served: false, failed: true, online: false })).toBe('offline');
    expect(profileCirclesPhase({ served: false, failed: false, online: false })).toBe('offline');
  });
});
