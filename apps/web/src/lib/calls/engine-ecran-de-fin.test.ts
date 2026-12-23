import { afterEach, describe, expect, test } from 'bun:test';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, harness } from '@/test-support/call-engine-harness';

import { canRetry } from './call-view';
import { resetCallTransportForTests } from './call-transport';
import { ENDED_RETRY_SCREEN_MS, ENDED_SCREEN_MS } from './engine';

/**
 * L'ÉCRAN DE FIN COMME iOS ET ANDROID (#25523) — iOS `CallRetryPolicy` : « Réessayer » seulement
 * après `failed` / `connectionLost`, jamais après `missed` ni `busy` ; l'écran tient 1,5 s
 * (`callEndSettleSeconds`), 12 s quand il offre « Réessayer » (`callEndRetryableSettleSeconds`).
 */

afterEach(() => resetCallTransportForTests());

const MISSED = { callId: 'call-1' };

const callerThenMissed = async (isGroup = false) => {
  const h = harness();
  await h.engine.start({ ...DIRECT, isGroup });
  h.engine.handle(SERVER_EVENTS.CALL_MISSED, MISSED);
  return h;
};

describe('l’écran de fin', () => {
  test('les durées sont celles d’iOS et d’Android', () => {
    expect(ENDED_SCREEN_MS).toBe(1_500);
    expect(ENDED_RETRY_SCREEN_MS).toBe(12_000);
  });

  test('un appel 1:1 manqué : pas de « Réessayer », l’écran tient les 10 s de « Laisser un message » (iOS `CallEndedHold`)', async () => {
    const h = await callerThenMissed();
    const ended = h.call();
    expect(ended?.phase).toMatchObject({ kind: 'ended', reason: 'missed' });
    expect(ended !== null && canRetry(ended)).toBe(false);
    expect(ended?.voicemail ?? null).not.toBeNull();
    h.advance(9_999);
    expect(h.call()?.phase.kind).toBe('ended');
    h.advance(1);
    expect(h.call()).toBeNull();
  });

  test('un appel de groupe manqué : ni « Réessayer » ni messagerie, fermé à 1,5 s', async () => {
    const h = await callerThenMissed(true);
    const ended = h.call();
    expect(ended?.phase).toMatchObject({ kind: 'ended', reason: 'missed' });
    expect(ended !== null && (canRetry(ended) || ended.voicemail !== null)).toBe(false);
    h.advance(1_499);
    expect(h.call()?.phase.kind).toBe('ended');
    h.advance(1);
    expect(h.call()).toBeNull();
  });

  test('un occupé : pas de « Réessayer », fermé à 1,5 s', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_ENDED, { callId: 'call-1', duration: 0, endedBy: 'peer', reason: 'busy' });
    const ended = h.call();
    expect(ended?.phase).toMatchObject({ kind: 'ended', reason: 'busy' });
    expect(ended !== null && canRetry(ended)).toBe(false);
    h.advance(1_499);
    expect(h.call()?.phase.kind).toBe('ended');
    h.advance(1);
    expect(h.call()).toBeNull();
  });

  test('un échec : « Réessayer » offert, l’écran tient 12 s', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_ENDED, { callId: 'call-1', duration: 0, endedBy: 'peer', reason: 'failed' });
    const ended = h.call();
    expect(ended?.phase).toMatchObject({ kind: 'ended', reason: 'failed' });
    expect(ended !== null && canRetry(ended)).toBe(true);
    h.advance(11_999);
    expect(h.call()?.phase.kind).toBe('ended');
    h.advance(1);
    expect(h.call()).toBeNull();
  });

  test('manqué vers une conversation chiffrée de bout en bout : aucune offre, fermé à 1,5 s (#26110)', async () => {
    const h = harness({ servesPlaintext: () => false });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_MISSED, MISSED);
    expect(h.call()?.voicemail).toBeNull();
    h.advance(1_499);
    expect(h.call()?.phase.kind).toBe('ended');
    h.advance(1);
    expect(h.call()).toBeNull();
  });

  test('en échec vers une conversation chiffrée : « Réessayer » seul, l’écran tient ses 12 s', async () => {
    const h = harness({ servesPlaintext: () => false });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_ENDED, { callId: 'call-1', duration: 0, endedBy: 'peer', reason: 'failed' });
    expect(h.call()?.voicemail).toBeNull();
    h.advance(11_999);
    expect(h.call()?.phase.kind).toBe('ended');
    h.advance(1);
    expect(h.call()).toBeNull();
  });

  test('le régime se demande pour la conversation de l’appel', async () => {
    const asked: string[] = [];
    const h = harness({ servesPlaintext: (conversationId) => asked.push(conversationId) > 0 });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_MISSED, MISSED);
    expect(asked).toEqual(['c-1']);
    expect(h.call()?.voicemail).toEqual({ callId: 'call-1', conversationId: 'c-1' });
  });
});
