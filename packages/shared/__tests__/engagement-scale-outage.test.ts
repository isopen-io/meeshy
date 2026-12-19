import { describe, it, expect } from 'vitest';
import { conversationEngagementForDay, type ConversationEngagementSnapshot } from '../types/engagement-scale';
import { neutralDaysIn } from '../utils/neutral-days';

const snapshot = (day: string | null): ConversationEngagementSnapshot => ({ conversationId: 'c1', totalPoints: 900, todayPoints: 12, streakDays: 26, day });

describe('conversationEngagementForDay traverse la coupure du 22 au 30 novembre (#21187)', () => {
  it('une série de 26 jours au 22 tient encore le 1er décembre, sans les points d’un autre jour', () => {
    expect(conversationEngagementForDay(snapshot('2026-11-22'), '2026-12-01', neutralDaysIn('UTC'))).toEqual({
      conversationId: 'c1',
      totalPoints: 900,
      todayPoints: 0,
      streakDays: 26,
      day: '2026-11-30',
    });
  });

  it('sert le jour effectif, qu’un ancien client relit sans connaître la coupure', () => {
    const served = conversationEngagementForDay(snapshot('2026-11-22'), '2026-11-30', neutralDaysIn('Asia/Tokyo'));
    expect(served).toMatchObject({ todayPoints: 0, streakDays: 26, day: '2026-11-30' });
    expect(conversationEngagementForDay(served, '2026-12-01')).toMatchObject({ todayPoints: 0, streakDays: 26 });
  });

  it('à Tokyo le 22 n’est pas neutre : une série arrêtée le 21 tombe', () => {
    expect(conversationEngagementForDay(snapshot('2026-11-21'), '2026-12-01', neutralDaysIn('Asia/Tokyo'))).toMatchObject({ streakDays: 0, day: '2026-11-29' });
  });

  it('sans coupure, rien ne change', () => {
    expect(conversationEngagementForDay(snapshot('2026-12-02'), '2026-12-02', neutralDaysIn('UTC'))).toEqual(snapshot('2026-12-02'));
    expect(conversationEngagementForDay(snapshot(null), '2026-12-02', neutralDaysIn('UTC'))).toMatchObject({ streakDays: 0, todayPoints: 0, day: null });
  });
});
