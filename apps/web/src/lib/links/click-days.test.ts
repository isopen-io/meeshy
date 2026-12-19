import { describe, expect, test } from 'bun:test';

import { clickDays } from './click-days';

const at = (iso: string) => ({ clickedAt: iso });
const NOW = new Date(2026, 9, 10, 15, 0, 0);
const local = (day: number, hour = 12) => new Date(2026, 9, day, hour, 0, 0).toISOString();

describe('clickDays — les clics d’un lien de suivi, jour par jour', () => {
  test('7 jours : sept seaux, du plus ancien à aujourd’hui, zéro là où personne n’a cliqué', () => {
    const days = clickDays([at(local(10, 9)), at(local(10, 14)), at(local(8))], 'week', NOW);
    expect(days).toHaveLength(7);
    expect(days.map((day) => day.count)).toEqual([0, 0, 0, 0, 1, 0, 2]);
    expect(days.at(-1)?.day.getDate()).toBe(10);
    expect(days[0]?.day.getDate()).toBe(4);
  });

  test('30 jours : trente seaux, un clic plus ancien n’y entre pas', () => {
    const days = clickDays([at(new Date(2026, 7, 1).toISOString()), at(local(9))], 'month', NOW);
    expect(days).toHaveLength(30);
    expect(days.reduce((sum, day) => sum + day.count, 0)).toBe(1);
  });

  test('tout : du premier clic à aujourd’hui ; aucun clic, aucun seau', () => {
    expect(clickDays([at(local(6)), at(local(10))], 'all', NOW)).toHaveLength(5);
    expect(clickDays([], 'all', NOW)).toEqual([]);
  });

  test('tout : jamais plus d’un an', () => {
    expect(clickDays([at(new Date(2020, 0, 1).toISOString())], 'all', NOW)).toHaveLength(365);
  });
});
