import { describe, expect, test } from 'bun:test';

import { bubbleOwnsEnd, ENDING_EXIT_MS, ENDING_EXIT_REDUCED_MS, ENDING_EXIT_SCALE, ENDING_HOLD_MS, endingExit, endingFarewell } from './call-reduced-ending';
import { ENDED_SCREEN_MS } from './engine';
import type { ActiveCall } from './call-store';

type Shape = Pick<ActiveCall, 'phase' | 'display' | 'endedDurationSec' | 'media' | 'callId' | 'direction'>;

const ended = (overrides: Partial<Shape> = {}): Shape => ({
  phase: { kind: 'ended', reason: 'remote', detail: null },
  display: 'bubble',
  endedDurationSec: 88,
  media: 'audio',
  callId: 'c1',
  direction: 'outgoing',
  ...overrides,
});

describe('la loi de tenue de la fin d’un appel réduit (#24394, miroir de CallReducedEnding)', () => {
  test('la vignette lit « Appel terminé » 0,9 s puis se résorbe 0,42 s : le tout tient dans la tenue de l’écran de fin', () => {
    expect(ENDING_HOLD_MS).toBe(900);
    expect(ENDING_EXIT_MS).toBe(420);
    expect(ENDING_HOLD_MS + ENDING_EXIT_MS).toBeLessThanOrEqual(ENDED_SCREEN_MS);
  });

  test('sous « Réduire les animations », un fondu seul : pas de rétrécissement, une durée courte', () => {
    expect(endingExit({ edge: 'right', reduce: true })).toEqual({ scale: 1, opacity: 0, origin: 'right center', ms: ENDING_EXIT_REDUCED_MS });
    expect(endingExit({ edge: 'left', reduce: false })).toEqual({ scale: ENDING_EXIT_SCALE, opacity: 0, origin: 'left center', ms: ENDING_EXIT_MS });
    expect(ENDING_EXIT_REDUCED_MS).toBeLessThan(ENDING_EXIT_MS);
  });

  test('la bulle garde la fin d’un appel réduit, et seulement elle', () => {
    expect(bubbleOwnsEnd(ended())).toBe(true);
    expect(bubbleOwnsEnd(ended({ display: 'full' }))).toBe(false);
    expect(bubbleOwnsEnd(ended({ display: 'pill' }))).toBe(false);
    expect(bubbleOwnsEnd(ended({ phase: { kind: 'connected' } }))).toBe(false);
  });

  test('« Appel terminé » et la durée, le vocabulaire de la carte de fin', () => {
    expect(endingFarewell(ended())).toEqual({ titleKey: 'call.ended.remote', duration: '1:28' });
    expect(endingFarewell(ended({ phase: { kind: 'ended', reason: 'local', detail: null } }))?.titleKey).toBe('call.ended.local');
    expect(endingFarewell(ended({ endedDurationSec: 0 }))?.duration).toBeNull();
    expect(endingFarewell(ended({ endedDurationSec: null }))?.duration).toBeNull();
  });

  test('un échec, dont le détail ne tient pas dans une vignette, s’y dit « terminé »', () => {
    expect(endingFarewell(ended({ phase: { kind: 'ended', reason: 'failed', detail: 'NO_ACK' } }))?.titleKey).toBe('call.ended.remote');
  });

  test('rien à dire tant que l’appel vit', () => {
    expect(endingFarewell(ended({ phase: { kind: 'connected' } }))).toBeNull();
  });
});
