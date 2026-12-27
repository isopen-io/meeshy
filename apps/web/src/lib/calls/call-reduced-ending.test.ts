import { describe, expect, test } from 'bun:test';

import { meeshyMotionRecipe } from '@/components/kit/meeshy-motion';

import { bubbleOwnsEnd, ENDING_EXIT_SCALE, ENDING_HOLD_MS, endingExit, endingFarewell } from './call-reduced-ending';
import { ENDED_SCREEN_MS } from './engine';
import { type ActiveCall, CONNECT_TIMEOUT, TAKEN_OVER } from './call-store';

type Shape = Pick<ActiveCall, 'phase' | 'display' | 'endedDurationSec' | 'media' | 'callId' | 'direction' | 'conversationId' | 'isGroup' | 'connectedAt' | 'voicemail'>;

const ended = (overrides: Partial<Shape> = {}): Shape => ({
  phase: { kind: 'ended', reason: 'remote', detail: null },
  display: 'bubble',
  endedDurationSec: 88,
  media: 'audio',
  callId: 'c1',
  direction: 'outgoing',
  conversationId: 'conv-1',
  isGroup: false,
  connectedAt: 1_000,
  ...overrides,
});

describe('la loi de tenue de la fin d’un appel réduit (#24394, miroir de CallReducedEnding)', () => {
  test('la vignette lit « Appel terminé » 0,9 s puis se résorbe au ressort morph du kit : le tout tient dans la tenue de l’écran de fin', () => {
    expect(ENDING_HOLD_MS).toBe(900);
    for (const reduce of [false, true]) {
      expect(ENDING_HOLD_MS + endingExit({ edge: 'right', reduce }).ms).toBeLessThanOrEqual(ENDED_SCREEN_MS);
    }
  });

  test('la résorption lit la table MeeshyMotion (`morph`), jamais une durée ni une courbe écrite à la main — comme `CallReducedEnding.exitSeconds` d’iOS', () => {
    const morph = meeshyMotionRecipe('morph', false);
    const reduced = meeshyMotionRecipe('morph', true);
    expect(endingExit({ edge: 'left', reduce: false })).toEqual({ scale: ENDING_EXIT_SCALE, opacity: 0, origin: 'left center', ms: morph.durationMs, easing: morph.easing });
    expect(endingExit({ edge: 'right', reduce: true })).toEqual({ scale: 1, opacity: 0, origin: 'right center', ms: reduced.durationMs, easing: reduced.easing });
    expect(reduced.durationMs).toBeLessThan(morph.durationMs);
  });

  test('la bulle garde la fin d’un appel réduit, et seulement elle', () => {
    expect(bubbleOwnsEnd(ended())).toBe(true);
    expect(bubbleOwnsEnd(ended({ display: 'full' }))).toBe(false);
    expect(bubbleOwnsEnd(ended({ display: 'pill' }))).toBe(false);
    expect(bubbleOwnsEnd(ended({ phase: { kind: 'connected' } }))).toBe(false);
  });

  test('une fin qui PROPOSE quelque chose (« Réessayer », « Laisser un message ») garde l’écran de fin : la vignette ne la tait pas', () => {
    const offer = { callId: 'c1', conversationId: 'conv-1' };
    expect(bubbleOwnsEnd(ended({ phase: { kind: 'ended', reason: 'connectionLost', detail: null } }))).toBe(false);
    expect(bubbleOwnsEnd(ended({ phase: { kind: 'ended', reason: 'failed', detail: 'NO_ACK' } }))).toBe(false);
    expect(bubbleOwnsEnd(ended({ phase: { kind: 'ended', reason: 'missed', detail: null }, connectedAt: null, voicemail: offer }))).toBe(false);
    expect(bubbleOwnsEnd(ended({ phase: { kind: 'ended', reason: 'connectionLost', detail: null }, direction: 'incoming' }))).toBe(true);
    expect(bubbleOwnsEnd(ended({ phase: { kind: 'ended', reason: 'missed', detail: null }, connectedAt: null, isGroup: true }))).toBe(true);
  });

  test('une fin scellée (aucune offre posée sur l’appel) finit sur la vignette (#26110)', () => {
    expect(bubbleOwnsEnd(ended({ phase: { kind: 'ended', reason: 'missed', detail: null }, connectedAt: null, voicemail: null }))).toBe(true);
    expect(bubbleOwnsEnd(ended({ phase: { kind: 'ended', reason: 'rejected', detail: null }, connectedAt: null }))).toBe(true);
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

  test('un appel repris par un autre appareil du compte s’y dit « continue ailleurs », comme l’écran de fin (#26276)', () => {
    expect(endingFarewell(ended({ phase: { kind: 'ended', reason: 'remote', detail: TAKEN_OVER } }))?.titleKey).toBe('call.ended.takenOver');
    expect(endingFarewell(ended({ phase: { kind: 'ended', reason: 'failed', detail: CONNECT_TIMEOUT } }))?.titleKey).toBe('call.ended.remote');
  });

  test('rien à dire tant que l’appel vit', () => {
    expect(endingFarewell(ended({ phase: { kind: 'connected' } }))).toBeNull();
  });
});
