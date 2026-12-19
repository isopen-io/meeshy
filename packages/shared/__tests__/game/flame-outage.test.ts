import { describe, expect, it } from 'vitest';
import { addDays } from '../../utils/game/day-prng';
import { advanceFlame, flameStatus } from '../../utils/game/flame';
import { restedLastActiveDay, type FlamePause } from '../../utils/game/flame-pause';
import { neutralDaysIn } from '../../utils/neutral-days';

const tokyo = neutralDaysIn('Asia/Tokyo');

const gestureOn = (params: { today: string; lastActiveDay: string; streak?: number; freezes?: number; pause?: FlamePause | null }) =>
  advanceFlame({
    lastActiveDay: restedLastActiveDay({ lastActiveDay: params.lastActiveDay, through: addDays(params.today, -1), pause: params.pause ?? null, neutral: tokyo }),
    today: params.today,
    streak: params.streak ?? 76,
    freezes: params.freezes ?? 0,
  });

const statusOn = (today: string, lastActiveDay: string) =>
  flameStatus({ lastActiveDay: restedLastActiveDay({ lastActiveDay, through: today, pause: null, neutral: tokyo }), today, streak: 76, freezes: 0 });

describe('la Flamme traverse la coupure du 22 au 30 novembre (#21187)', () => {
  it('une série de 76 jours au 22 reprend le 30 à 77, sans Veilleuse consommée', () => {
    expect(gestureOn({ today: '2026-11-30', lastActiveDay: '2026-11-22', freezes: 2 })).toMatchObject({ outcome: 'continued', streak: 77, freezes: 2, freezesUsed: 0 });
  });

  it('reprise le 1er décembre seulement : le 30, jour neutre, n’est pas manqué', () => {
    expect(gestureOn({ today: '2026-12-01', lastActiveDay: '2026-11-22' })).toMatchObject({ outcome: 'continued', streak: 77 });
  });

  it('le 2 décembre sans geste depuis le 22, un vrai jour manqué éteint la Flamme', () => {
    expect(gestureOn({ today: '2026-12-02', lastActiveDay: '2026-11-22' })).toMatchObject({ outcome: 'broken', missedDays: 1, lostStreak: 76 });
  });

  it('à Tokyo, le 22 n’est pas neutre : le manquer coûte une Veilleuse', () => {
    expect(gestureOn({ today: '2026-11-30', lastActiveDay: '2026-11-21', freezes: 1 })).toMatchObject({ outcome: 'protected', streak: 77, freezes: 0, freezesUsed: 1 });
    expect(gestureOn({ today: '2026-11-30', lastActiveDay: '2026-11-21', freezes: 0 })).toMatchObject({ outcome: 'broken', missedDays: 1 });
  });

  it('se lit allumée le 30 et à risque le 1er décembre', () => {
    expect(statusOn('2026-11-30', '2026-11-22')).toBe('lit');
    expect(statusOn('2026-12-01', '2026-11-22')).toBe('at-risk');
    expect(statusOn('2026-12-02', '2026-11-22')).toBe('out');
  });

  it('se cumule avec une veille du compte sans compter deux fois un jour', () => {
    const pause: FlamePause = { from: '2026-11-28', until: '2026-12-02' };
    expect(gestureOn({ today: '2026-12-03', lastActiveDay: '2026-11-22', pause })).toMatchObject({ outcome: 'continued', streak: 77 });
    expect(gestureOn({ today: '2026-12-04', lastActiveDay: '2026-11-22', pause })).toMatchObject({ outcome: 'broken', missedDays: 1 });
  });
});
