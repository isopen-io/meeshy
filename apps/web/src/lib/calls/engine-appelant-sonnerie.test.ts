import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, harness, ME, PEER, type FakeLink } from '@/test-support/call-engine-harness';

import { callStatusKey } from './call-view';
import { resetCallTransportForTests } from './call-transport';
import { OUTGOING_RING_TIMEOUT_MS, OUTGOING_WAIT_LONG_MS } from './engine';

/**
 * L'APPELANT LIT L'ÉTAT RÉEL DE L'AUTRE APPAREIL (#24240) — « Appel… », puis
 * « En attente du correspondant… » après 6 s sans `participant-joined`, puis
 * « Sonnerie… » à la jointure, « Connexion… » à la réponse SDP. Miroir de
 * `CallOutgoingStatus.of(state:waitedLong:)` (iOS).
 */

afterEach(() => resetCallTransportForTests());

const JOINED = { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina', isAudioEnabled: true, isVideoEnabled: false } };
const ANSWER = { callId: 'call-1', signal: { type: 'answer', from: PEER, to: ME, sdp: 'v=0', negotiationId: 1 } };

const statusOf = (h: ReturnType<typeof harness>): string | null => {
  const call = h.call();
  return call === null ? null : callStatusKey(call);
};

describe('appelant avant le décroché', () => {
  test('« Appel… » dès l’accusé', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    expect(statusOf(h)).toBe('call.outgoing.ringing');
  });

  test('« En attente du correspondant… » après 6 s sans participant-joined', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.advance(OUTGOING_WAIT_LONG_MS - 1);
    expect(statusOf(h)).toBe('call.outgoing.ringing');
    h.advance(1);
    expect(statusOf(h)).toBe('call.outgoing.waiting');
  });

  test('« Sonnerie… » au participant-joined, même après les 6 s', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.advance(OUTGOING_WAIT_LONG_MS);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
    expect(h.call()?.phase.kind).toBe('outgoing');
    expect(statusOf(h)).toBe('call.outgoing.peerRinging');
  });

  test('participant-joined en sonnerie ne coupe ni la tonalité ni le minuteur de 45 s', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
    expect(h.tones.at(-1)).toBe('start:ringback');
    h.advance(OUTGOING_RING_TIMEOUT_MS);
    expect(h.call()?.phase).toEqual({ kind: 'ended', reason: 'missed', detail: null });
    expect(h.names(h.requested)).toContain(CLIENT_EVENTS.CALL_END);
  });

  test('« Connexion… » à la réponse SDP, tonalité coupée', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, ANSWER);
    expect(h.call()?.phase.kind).toBe('connecting');
    expect(statusOf(h)).toBe('call.connecting');
    expect(h.tones.at(-1)).toBe('stop');
  });

  test('ancien appelé (jointure au décroché) : l’enchaînement reste sonnerie → connexion → connecté', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, ANSWER);
    h.linkState(h.links[0] as FakeLink, 'connected');
    expect(h.call()?.phase.kind).toBe('connected');
  });

  test('un lien connecté sans description reçue prime : jamais bloqué en sonnerie', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
    h.linkState(h.links[0] as FakeLink, 'connected');
    expect(h.call()?.phase.kind).toBe('connected');
  });
});
