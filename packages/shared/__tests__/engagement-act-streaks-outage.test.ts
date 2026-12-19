import { describe, it, expect } from 'vitest';
import { nextActStreak } from '../types/engagement-act-streaks';
import { neutralDaysIn } from '../utils/neutral-days';

const prev = { currentDays: 76, longestDays: 76, lastDay: '2026-11-22' };

describe('nextActStreak traverse la coupure du 22 au 30 novembre (#21187)', () => {
  it('76 jours au 22, repris le 30 : 77', () => {
    expect(nextActStreak(prev, '2026-11-30', neutralDaysIn('UTC'))).toMatchObject({ currentDays: 77, lastDay: '2026-11-30', advanced: true });
  });

  it('repris le 1er décembre : le 30 neutre n’est pas manqué', () => {
    expect(nextActStreak(prev, '2026-12-01', neutralDaysIn('Asia/Tokyo'))).toMatchObject({ currentDays: 77 });
  });

  it('à Tokyo, le 22 n’est pas neutre : un acte arrêté le 21 repart à 1', () => {
    expect(nextActStreak({ ...prev, lastDay: '2026-11-21' }, '2026-11-30', neutralDaysIn('Asia/Tokyo'))).toMatchObject({ currentDays: 1, longestDays: 76 });
    expect(nextActStreak({ ...prev, lastDay: '2026-11-21' }, '2026-11-30', neutralDaysIn('UTC'))).toMatchObject({ currentDays: 77 });
  });

  it('un vrai jour manqué après la coupure casse encore la série', () => {
    expect(nextActStreak(prev, '2026-12-02', neutralDaysIn('UTC'))).toMatchObject({ currentDays: 1 });
  });
});
