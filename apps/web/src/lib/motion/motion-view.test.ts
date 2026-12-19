import { beforeAll, describe, expect, test } from 'bun:test';

import type { MotionState } from '@meeshy/shared/types/motion';

import { loadMotionCatalog } from '@/lib/i18n-motion-catalog';

import { shouldWarnMaybeDriving } from './maybe-driving';
import { motionHeadline } from './motion-view';

/**
 * CE QUE LE MODE DE DÉPLACEMENT DIT (#18742, TEL-06 ; ACT-02 #18754) — la règle, une pour les cinq modes et la même
 * qu'« en appel » : moins d'une heure, la DURÉE en minutes (« À pied depuis 10 min ») ; une heure et plus, l'HEURE
 * du début à l'horloge et au format de la locale du lecteur (« Immobile depuis 14:05 »). Et « peut-être au volant » :
 * un avertissement avant l'appel quand l'état servi, non expiré, est `automotive` — et seulement alors.
 */

beforeAll(async () => {
  await Promise.all([loadMotionCatalog('fr'), loadMotionCatalog('en')]);
});

const PARIS = { timeZone: 'Europe/Paris' } as const;
const NOW = Date.parse('2026-11-30T13:30:00.000Z');

const state = (overrides: Partial<MotionState> = {}): MotionState => ({
  userId: 'b'.repeat(24),
  mode: 'walking',
  since: '2026-11-30T13:20:00.000Z',
  expiresAt: '2026-11-30T13:51:00.000Z',
  ...overrides,
});

describe('motionHeadline', () => {
  test('moins d’une heure : la durée, en minutes', () => {
    expect(motionHeadline(state(), 'fr', { now: NOW, ...PARIS })).toBe('À pied depuis 10 min');
    expect(motionHeadline(state({ mode: 'cycling', since: '2026-11-30T13:25:00.000Z' }), 'fr', { now: NOW, ...PARIS })).toBe('À vélo depuis 5 min');
    expect(motionHeadline(state({ mode: 'automotive', since: '2026-11-30T13:18:00.000Z' }), 'fr', { now: NOW, ...PARIS })).toBe('En voiture depuis 12 min');
    expect(motionHeadline(state({ mode: 'transit', since: '2026-11-30T13:10:00.000Z' }), 'fr', { now: NOW, ...PARIS })).toBe('En transport depuis 20 min');
  });

  test('jamais « 0 min » : une minute au moins', () => {
    expect(motionHeadline(state({ since: '2026-11-30T13:29:40.000Z' }), 'fr', { now: NOW, ...PARIS })).toBe('À pied depuis 1 min');
  });

  test('immobile depuis une heure et plus : l’heure du début, au format de la locale', () => {
    const since = '2026-11-30T03:05:00.000Z';
    expect(motionHeadline(state({ mode: 'stationary', since }), 'fr', { now: NOW, ...PARIS })).toBe('Immobile depuis 04:05');
    expect(motionHeadline(state({ mode: 'stationary', since }), 'en', { now: NOW, ...PARIS })).toBe('Still since 04:05 AM');
  });

  test('immobile depuis la veille : le jour s’ajoute, comme « en appel »', () => {
    expect(motionHeadline(state({ mode: 'stationary', since: '2026-11-29T21:05:00.000Z' }), 'fr', { now: NOW, ...PARIS })).toBe('Immobile depuis dimanche 22:05');
  });

  test('en mouvement depuis une heure et plus : la durée, en heures et minutes', () => {
    expect(motionHeadline(state({ mode: 'automotive', since: '2026-11-30T12:10:00.000Z' }), 'fr', { now: NOW, ...PARIS })).toBe('En voiture depuis 1 h 20 min');
    expect(motionHeadline(state({ mode: 'transit', since: '2026-11-30T11:30:00.000Z' }), 'en', { now: NOW, ...PARIS })).toBe('On public transport for 2 h 0 min');
  });

  test('la limite d’une heure tombe du côté des heures', () => {
    expect(motionHeadline(state({ since: '2026-11-30T12:30:00.000Z' }), 'fr', { now: NOW, ...PARIS })).toBe('À pied depuis 1 h 0 min');
    expect(motionHeadline(state({ since: '2026-11-30T12:30:01.000Z' }), 'fr', { now: NOW, ...PARIS })).toBe('À pied depuis 59 min');
  });
});

describe('shouldWarnMaybeDriving', () => {
  test('`automotive` servi et non expiré : avertir', () => {
    expect(shouldWarnMaybeDriving(state({ mode: 'automotive' }), NOW)).toBe(true);
  });

  test('aucun état : appeler sans détour', () => {
    expect(shouldWarnMaybeDriving(null, NOW)).toBe(false);
  });

  test('à pied, à vélo, en transport ou immobile : appeler sans détour', () => {
    const modes = ['walking', 'cycling', 'transit', 'stationary'] as const;
    expect(modes.map((mode) => shouldWarnMaybeDriving(state({ mode }), NOW))).toEqual([false, false, false, false]);
  });

  test('un `automotive` expiré n’avertit plus', () => {
    const expiresAt = Date.parse('2026-11-30T13:51:00.000Z');
    expect(shouldWarnMaybeDriving(state({ mode: 'automotive' }), expiresAt - 1)).toBe(true);
    expect(shouldWarnMaybeDriving(state({ mode: 'automotive' }), expiresAt)).toBe(false);
  });
});
