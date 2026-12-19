/**
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { neutralDaysIn } from '@meeshy/shared/utils/neutral-days';
import { parseBackupRows, restoredAcrossOutage } from '../outageStreakCatchUp';

const utc = neutralDaysIn('UTC');
const tokyo = neutralDaysIn('Asia/Tokyo');

describe('restoredAcrossOutage — la série d’avant la coupure, rendue (#21187)', () => {
  it('76 jours au 22, une série repartie le 30 et tenue 2 jours : 78', () => {
    expect(restoredAcrossOutage({ before: { days: 76, lastDay: '2026-11-22' }, after: { days: 2, lastDay: '2026-12-01' }, neutral: utc })).toBe(78);
  });

  it('à Tokyo, arrêtée le 21 : le 22 était un vrai jour manqué, rien n’est rendu', () => {
    expect(restoredAcrossOutage({ before: { days: 76, lastDay: '2026-11-21' }, after: { days: 1, lastDay: '2026-11-30' }, neutral: tokyo })).toBeNull();
  });

  it('un vrai jour manqué après la coupure : rien n’est rendu', () => {
    expect(restoredAcrossOutage({ before: { days: 76, lastDay: '2026-11-22' }, after: { days: 1, lastDay: '2026-12-02' }, neutral: utc })).toBeNull();
  });

  it('idempotent : une série déjà rendue ne se rend pas deux fois', () => {
    expect(restoredAcrossOutage({ before: { days: 76, lastDay: '2026-11-22' }, after: { days: 78, lastDay: '2026-12-01' }, neutral: utc })).toBeNull();
  });

  it('une ligne inchangée depuis la sauvegarde n’est pas une rupture', () => {
    expect(restoredAcrossOutage({ before: { days: 26, lastDay: '2026-11-22' }, after: { days: 26, lastDay: '2026-11-22' }, neutral: utc })).toBeNull();
  });

  it('refuse des jours illisibles ou des séries vides', () => {
    expect(restoredAcrossOutage({ before: { days: 0, lastDay: '2026-11-22' }, after: { days: 1, lastDay: '2026-11-30' }, neutral: utc })).toBeNull();
    expect(restoredAcrossOutage({ before: { days: 4, lastDay: 'nope' }, after: { days: 1, lastDay: '2026-11-30' }, neutral: utc })).toBeNull();
  });
});

describe('parseBackupRows — un export mongoexport --jsonArray de la sauvegarde', () => {
  it('lit les identifiants et les dates en JSON étendu, et écarte ce qui ne se lit pas', () => {
    const rows = parseBackupRows(
      JSON.stringify([
        { userId: { $oid: 'a'.repeat(24) }, conversationId: { $oid: 'b'.repeat(24) }, streakDays: 26, day: { $date: '2026-11-22T00:00:00Z' } },
        { userId: { $oid: 'a'.repeat(24) }, act: 'post', currentDays: 9, lastDay: '2026-11-22' },
        { userId: 'pas-un-id', streakDays: 3 },
      ]),
    );

    expect(rows).toEqual([
      { userId: 'a'.repeat(24), key: 'b'.repeat(24), days: 26, lastDay: '2026-11-22' },
      { userId: 'a'.repeat(24), key: 'post', days: 9, lastDay: '2026-11-22' },
    ]);
  });
});
