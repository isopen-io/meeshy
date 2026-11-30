import { describe, expect, it } from 'vitest';
import { PAIR_INTERACTION_NATURES, activeWeekStreak, type PairDay, type PairInteractionNature, type SideCounts } from '../utils/relation-interactions';

const side = (counts: Partial<Record<PairInteractionNature, number>>): SideCounts =>
  Object.fromEntries(PAIR_INTERACTION_NATURES.map((n) => [n, counts[n] ?? 0])) as SideCounts;

const exchanged = (day: string): PairDay => ({ day, low: side({ message: 1 }), high: side({ message: 1 }) });

const NOW = new Date('2026-12-09T10:00:00Z');

describe('activeWeekStreak traverse la coupure du 22 au 30 novembre (#21187)', () => {
  const before = ['2026-10-27', '2026-11-03', '2026-11-10'].map(exchanged);

  it('les semaines touchées par la coupure, sans échange, ne cassent pas la série et ne comptent pas', () => {
    expect(activeWeekStreak({ days: [...before, exchanged('2026-12-08')], now: NOW })).toBe(4);
  });

  it('une semaine touchée par la coupure où les deux ont échangé compte', () => {
    expect(activeWeekStreak({ days: [...before, exchanged('2026-11-17'), exchanged('2026-12-08')], now: NOW })).toBe(5);
  });

  it('une semaine manquée hors de la coupure casse encore la série', () => {
    expect(activeWeekStreak({ days: [exchanged('2026-10-27'), exchanged('2026-11-03'), exchanged('2026-12-08')], now: NOW })).toBe(1);
  });

  it('la semaine en cours pendant la reprise, sans échange, laisse la série d’avant intacte', () => {
    expect(activeWeekStreak({ days: before, now: new Date('2026-12-02T10:00:00Z') })).toBe(3);
  });

  it('respecte encore le plancher `notBefore`', () => {
    expect(activeWeekStreak({ days: [...before, exchanged('2026-12-08')], now: NOW, notBefore: new Date('2026-11-09T00:00:00Z') })).toBe(2);
  });
});
