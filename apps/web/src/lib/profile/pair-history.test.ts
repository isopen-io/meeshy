import { describe, expect, test } from 'bun:test';

import type { InCommonHistoryStep } from '@/lib/api/in-common';

import { historyDateLabel, historyStepId, historyTimelineOf } from './pair-history';

/** « NOTRE HISTOIRE » (#20538) — ce que la frise relie, décidé hors de la vue. */

const day = (n: number): number => Date.UTC(2026, 2, n, 12);
const first = (n: number): InCommonHistoryStep => ({ kind: 'first-message', at: day(n) });
const level = (value: 'ACQUAINTANCE' | 'FRIEND' | 'CLOSE' | 'BLOOD', n: number): InCommonHistoryStep => ({ kind: 'level', level: value, at: day(n) });
const messages = (count: number, n: number): InCommonHistoryStep => ({ kind: 'messages-milestone', count, at: day(n) });
const ids = (steps: readonly InCommonHistoryStep[]): readonly string[] => historyTimelineOf(steps).map(historyStepId);

describe('historyTimelineOf', () => {
  test('dans l’ordre du temps, une fois par sorte, la première date gardée', () => {
    expect(ids([messages(1000, 20), first(1), level('FRIEND', 5), level('FRIEND', 9)])).toEqual(['first-message', 'FRIEND', 'messages-1000']);
    expect(historyTimelineOf([level('FRIEND', 9), level('FRIEND', 5), first(1)])[1]?.at).toBe(day(5));
  });

  test('les cercles se lisent dans l’ordre de leurs rangs, aux places qu’ils occupent', () => {
    expect(ids([first(1), level('FRIEND', 3), messages(1000, 4), level('ACQUAINTANCE', 6)])).toEqual(['first-message', 'ACQUAINTANCE', 'messages-1000', 'FRIEND']);
  });

  test('une seule étape ne se relie à rien : pas de frise', () => {
    expect(ids([first(1)])).toEqual([]);
    expect(ids([])).toEqual([]);
  });

  test('au-delà de cinq, le départ reste et les quatre dernières le suivent', () => {
    expect(ids([first(1), level('ACQUAINTANCE', 2), level('FRIEND', 3), messages(1000, 4), level('CLOSE', 5), level('BLOOD', 6), messages(10000, 7)])).toEqual([
      'first-message',
      'messages-1000',
      'CLOSE',
      'BLOOD',
      'messages-10000',
    ]);
  });
});

describe('historyDateLabel', () => {
  test('l’année ne se dit que si ce n’est pas celle d’aujourd’hui', () => {
    expect(historyDateLabel(day(6), 'fr', new Date(day(20)))).toBe('6 mars');
    expect(historyDateLabel(day(6), 'fr', new Date(Date.UTC(2027, 5, 1)))).toBe('6 mars 2026');
  });
});
