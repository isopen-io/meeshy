import { beforeAll, describe, expect, test } from 'bun:test';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';

import { bringBadgeText, bringRemainingBadge, bringSpokenCount } from './bring-remaining-badge';

beforeAll(async () => {
  await loadCirclesCatalog('fr');
});

const open = (remainingToday: number | null, perDay: number | null = 3) => ({ available: true, perDay, remainingToday, resetsAt: null });

describe('ce que l’icône du Bring dit de ce qui reste (#24076, miroir de BringRemainingBadge d’iOS)', () => {
  test('0 : épuisé ; 1 : la pastille ; 2, M ou sans limite : rien', () => {
    expect(bringRemainingBadge(open(0))).toBe('exhausted');
    expect(bringRemainingBadge(open(1))).toBe('last');
    expect(bringRemainingBadge(open(2))).toBe('silent');
    expect(bringRemainingBadge(open(3, 3))).toBe('silent');
    expect(bringRemainingBadge(open(null, null))).toBe('silent');
  });

  test('sans disponibilité servie, ou fermée, rien', () => {
    expect(bringRemainingBadge(null)).toBe('silent');
    expect(bringRemainingBadge({ available: false, perDay: 0, remainingToday: 0, resetsAt: null })).toBe('silent');
  });

  test('la pastille écrit 1 dans les chiffres de la langue, et rien d’autre ne s’écrit', () => {
    expect(bringBadgeText('fr', 'last')).toBe('1');
    expect(bringBadgeText('ar', 'last')).toBe(new Intl.NumberFormat('ar').format(1));
    expect(bringBadgeText('fr', 'silent')).toBeNull();
    expect(bringBadgeText('fr', 'exhausted')).toBeNull();
  });

  test('le compte complet reste dit', () => {
    expect(bringSpokenCount('fr', open(2))).toBe('Restants aujourd’hui : 2');
    expect(bringSpokenCount('fr', open(1))).toBe('Restants aujourd’hui : 1');
    expect(bringSpokenCount('fr', open(null))).toBe('Sans limite aujourd’hui');
    expect(bringSpokenCount('fr', null)).toBeNull();
  });
});
