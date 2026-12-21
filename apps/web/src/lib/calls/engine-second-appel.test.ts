import { afterEach, describe, expect, test } from 'bun:test';
import { CALL_RING_GC_MS, CALL_WAITING_AUTO_DECLINE_MS, CALL_WAITING_HANDOFF_MS } from '@meeshy/shared/types/call-rules';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, PEER, flush, harness } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';
import { INCOMING_RING_SAFETY_MS } from './engine-ring';

/**
 * **UN SECOND APPEL SE PROPOSE 15 s, LE PLUS RÉCENT REMPLACE L'ANCIEN** (#24469) — iso iOS
 * (`CallIncomingRing.swift`, `CallWaitingBannerView.swift`) : un troisième appel refuse le second
 * (`rejected`, jamais un faux « manqué »), 15 s sans réponse refusent, la passation de
 * « Raccrocher et répondre » dure 0,5 s puis revalide, et la sonnerie perdue s'arrête à 75 s.
 */

afterEach(() => resetCallTransportForTests());

const incoming = (callId: string) => ({ callId, conversationId: `c-${callId}`, mode: 'p2p', type: 'audio', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] });
const ends = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END);
const joins = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_JOIN);

describe('second appel entrant (#24469)', () => {
  test('les durées sont celles d’iOS', () => {
    expect(CALL_WAITING_AUTO_DECLINE_MS).toBe(15_000);
    expect(CALL_WAITING_HANDOFF_MS).toBe(500);
    expect(INCOMING_RING_SAFETY_MS).toBe(CALL_RING_GC_MS);
    expect(INCOMING_RING_SAFETY_MS).toBe(75_000);
  });

  test('un troisième appel : l’ancien est refusé, le nouveau est proposé', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-3'));
    await flush();
    expect(h.store.getState().waiting?.callId).toBe('call-3');
    expect(ends(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-2', reason: 'rejected' }]]);
  });

  test('le même appel rejoué ne se refuse pas lui-même', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    await flush();
    expect(h.store.getState().waiting?.callId).toBe('call-2');
    expect(ends(h.requested)).toHaveLength(0);
  });

  test('15 s sans réponse : call:end rejected, la bannière part', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    h.advance(CALL_WAITING_AUTO_DECLINE_MS - 1);
    expect(h.store.getState().waiting?.callId).toBe('call-2');
    h.advance(1);
    await flush();
    expect(h.store.getState().waiting).toBeNull();
    expect(ends(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-2', reason: 'rejected' }]]);
  });

  test('le remplaçant repart pour 15 s pleines', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    h.advance(10_000);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-3'));
    h.advance(10_000);
    await flush();
    expect(h.store.getState().waiting?.callId).toBe('call-3');
    h.advance(5_000);
    await flush();
    expect(h.store.getState().waiting).toBeNull();
    expect(ends(h.requested).map(([, payload]) => (payload as { callId: string }).callId)).toEqual(['call-2', 'call-3']);
  });

  test('refusé à la main : le minuteur ne refuse pas une seconde fois', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    h.engine.declineWaiting();
    h.advance(CALL_WAITING_AUTO_DECLINE_MS + 1);
    await flush();
    expect(ends(h.requested)).toHaveLength(1);
  });

  test('l’appelant en attente raccroche : le minuteur ne refuse rien', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    h.engine.handle(SERVER_EVENTS.CALL_ENDED, { callId: 'call-2', duration: 0, endedBy: PEER, reason: 'cancelled' });
    expect(h.store.getState().waiting).toBeNull();
    h.advance(CALL_WAITING_AUTO_DECLINE_MS + 1);
    await flush();
    expect(ends(h.requested)).toHaveLength(0);
  });

  test('Raccrocher et répondre : le second appel n’est décroché qu’après 0,5 s', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    const answered = h.engine.answerWaiting();
    await flush();
    expect(h.store.getState().waiting).toBeNull();
    expect(joins(h.requested)).toHaveLength(0);
    h.advance(CALL_WAITING_HANDOFF_MS);
    await answered;
    await flush();
    expect(joins(h.requested).map(([, payload]) => (payload as { callId: string }).callId)).toContain('call-2');
  });

  test('l’appelant en attente raccroche pendant la passation : rien n’est décroché', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    const answered = h.engine.answerWaiting();
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_ENDED, { callId: 'call-2', duration: 0, endedBy: PEER, reason: 'cancelled' });
    h.advance(CALL_WAITING_HANDOFF_MS);
    await answered;
    await flush();
    expect(joins(h.requested)).toHaveLength(0);
    expect(h.call()).toBeNull();
  });

  test('un autre appel arrive pendant la passation : l’ancien choix est abandonné', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    const answered = h.engine.answerWaiting();
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-3'));
    h.advance(CALL_WAITING_HANDOFF_MS);
    await answered;
    await flush();
    expect(joins(h.requested)).toHaveLength(0);
    expect(h.call()).toMatchObject({ callId: 'call-3', phase: { kind: 'incoming' } });
  });

  test('le moteur démonté : la bannière part et rien n’est refusé ni décroché après coup', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    h.engine.dispose();
    expect(h.store.getState().waiting).toBeNull();
    h.advance(CALL_WAITING_AUTO_DECLINE_MS + 1);
    await flush();
    expect(ends(h.requested)).toHaveLength(0);
  });

  test('le moteur démonté pendant la passation : rien n’est décroché', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-2'));
    const answered = h.engine.answerWaiting();
    await flush();
    h.engine.dispose();
    h.advance(CALL_WAITING_HANDOFF_MS);
    await answered;
    await flush();
    expect(joins(h.requested)).toHaveLength(0);
    expect(h.call()).toBeNull();
  });

  test('75 s de sonnerie perdue : retour au repos', () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, incoming('call-9'));
    h.advance(74_999);
    expect(h.call()).not.toBeNull();
    h.advance(1);
    expect(h.call()).toBeNull();
  });
});
