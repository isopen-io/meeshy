import { beforeAll, describe, expect, test } from 'bun:test';

import { loadRowMenuCatalog } from '@/lib/i18n-row-menu-catalog';

import { memberCountLabel, rowTimestampLabel } from './row-extra';

beforeAll(async () => {
  await Promise.all(['fr', 'en', 'de'].map((l) => loadRowMenuCatalog(l as 'fr')));
});

describe('memberCountLabel — le compte de membres parle la langue du lecteur', () => {
  test('pluriel et singulier, jamais « 1 membres »', () => {
    expect(memberCountLabel(1, 'fr')).toBe('1 membre');
    expect(memberCountLabel(12, 'fr')).toBe('12 membres');
    expect(memberCountLabel(3, 'en')).toBe('3 members');
    expect(memberCountLabel(1, 'de')).toBe('1 Mitglied');
  });

  test('le chiffre suit les conventions de la langue (grands comptes)', () => {
    expect(memberCountLabel(1500, 'en')).toBe('1,500 members');
  });
});

describe('rowTimestampLabel — la rangée magnifiée dit la date ET l’heure, comme LentilleFocusCard.fullTimestamp (#21704)', () => {
  const at = new Date('2026-10-14T12:00:00.000Z');
  test('date lisible et heure, dans la langue', () => {
    expect(rowTimestampLabel(at, 'en')).toContain('Oct 14, 2026');
    expect(rowTimestampLabel(at, 'en')).toMatch(/\d{1,2}:\d{2}/u);
    expect(rowTimestampLabel(at, 'fr')).toContain('oct');
  });

  test('une date absente ou invalide ne rend rien', () => {
    expect(rowTimestampLabel(undefined, 'fr')).toBe('');
    expect(rowTimestampLabel('pas une date', 'fr')).toBe('');
  });
});
