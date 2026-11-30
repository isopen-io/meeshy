/**
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { nextConversationEngagement, viewerSnapshot } from '../ConversationEngagementRecorder';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

const day = (key: string): Date => new Date(`${key}T00:00:00.000Z`);

const row = (key: string) => ({
  totalPoints: 900,
  dayPoints: 12,
  day: day(key),
  dayCounts: { 'content.text_message': 3 },
  streakDays: 26,
  longestStreakDays: 26,
});

describe('la série d’une conversation traverse la coupure du 22 au 30 novembre (#21187)', () => {
  it('26 jours au 22, un message le 30 : 27', () => {
    const next = nextConversationEngagement(row('2026-11-22'), {
      today: day('2026-11-30'),
      axisKey: 'content.text_message',
      points: 4,
      timezone: 'Asia/Tokyo',
    });

    expect(next).toMatchObject({ dayPoints: 4, streakDays: 27, longestStreakDays: 27 });
  });

  it('à Tokyo, arrêtée le 21 : le 22 n’est pas neutre, la série repart à 1', () => {
    const next = nextConversationEngagement(row('2026-11-21'), {
      today: day('2026-11-30'),
      axisKey: 'content.text_message',
      points: 4,
      timezone: 'Asia/Tokyo',
    });

    expect(next).toMatchObject({ streakDays: 1, longestStreakDays: 26 });
  });

  it('le lecteur voit sa série tenue le 1er décembre, servie avec son jour effectif', () => {
    expect(viewerSnapshot('c1', row('2026-11-22'), day('2026-12-01'), 'UTC')).toEqual({
      conversationId: 'c1',
      totalPoints: 900,
      todayPoints: 0,
      streakDays: 26,
      day: '2026-11-30',
    });
  });
});
