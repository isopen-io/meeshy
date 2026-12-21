import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, ME, PEER, type FakeLink } from '@/test-support/call-engine-harness';

import { CONNECT_TIMEOUT } from './call-connect-watch';
import type { JoinCallRequest } from './engine';
import { callStatusKey, canRetry } from './call-view';
import { resetCallTransportForTests } from './call-transport';

/**
 * « CONNEXION… » A UNE LIMITE (#24459) — iOS `CallReliabilityPolicy.evaluateConnecting` :
 * une relance ICE à 12 s, l'échec « Délai d'appel dépassé » à 25 s, et un appelé qui a
 * décroché sans offre n'attend pas plus de 30 s. La fin est `failed`, jamais `missed`.
 */

afterEach(() => resetCallTransportForTests());

const JOINED = { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina', isAudioEnabled: true, isVideoEnabled: false } };
const ANSWER = { callId: 'call-1', signal: { type: 'answer', from: PEER, to: ME, sdp: 'v=0', negotiationId: 1 } };
const INITIATED = { callId: 'call-9', conversationId: 'c-1', mode: 'p2p', type: 'audio', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [], iceServers: [{ urls: 'turn:turn.example' }] };
const OFFER = { callId: 'call-9', signal: { type: 'offer', from: PEER, to: ME, sdp: 'v=0', negotiationId: 1 } };

/**
 * Le guet bat toutes les 2 s : `seconds` secondes de pas de 2 s. L'horloge ICE naît au PREMIER pas
 * qui voit « Connexion… » (iOS : au premier tour du moniteur), que `callerConnecting` joue déjà. Le
 * guet prend aussi un pas à son armement (l'accusé de `call:join`) : l'attente de l'offre se compte
 * depuis le décroché, comme le minuteur d'offre d'iOS (`scheduleSdpOfferTimeout`).
 */
const tick = async (h: ReturnType<typeof harness>, seconds: number): Promise<void> => {
  for (let elapsed = 0; elapsed < seconds; elapsed += 2) {
    h.advance(2_000);
    await h.sampleQuality();
  }
};

const callerConnecting = async () => {
  const h = harness();
  await h.engine.start(DIRECT);
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
  h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, ANSWER);
  expect(h.call()?.phase.kind).toBe('connecting');
  await tick(h, 2);
  return h;
};

const calleeAnswered = async () => {
  const h = harness();
  h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED);
  await flush();
  await h.engine.accept();
  expect(h.call()?.phase.kind).toBe('connecting');
  return h;
};

const joiner = async (request: Partial<JoinCallRequest> = {}) => {
  const h = harness();
  await h.engine.join({ ...DIRECT, callId: 'call-1', ...request });
  expect(h.call()?.phase.kind).toBe('connecting');
  return h;
};

describe('appelant en « Connexion… »', () => {
  test('connexion à 8 s : rien ne bouge', async () => {
    const h = await callerConnecting();
    await tick(h, 8);
    expect((h.links[0] as FakeLink).firstRestarts).toBe(0);
    expect(h.call()?.phase.kind).toBe('connecting');
  });

  test('12 s : une relance ICE, pas deux', async () => {
    const h = await callerConnecting();
    await tick(h, 12);
    expect((h.links[0] as FakeLink).firstRestarts).toBe(1);
    await tick(h, 10);
    expect((h.links[0] as FakeLink).firstRestarts).toBe(1);
    expect(h.call()?.phase.kind).toBe('connecting');
  });

  test('25 s : l\'échec est dit — failed, détail du délai, appel quitté côté serveur, jamais missed', async () => {
    const h = await callerConnecting();
    await tick(h, 26);
    expect(h.call()?.phase).toEqual({ kind: 'ended', reason: 'failed', detail: CONNECT_TIMEOUT });
    expect(h.names(h.requested)).toContain(CLIENT_EVENTS.CALL_END);
    const ended = h.call();
    expect(ended === null ? null : callStatusKey(ended)).toBe('call.ended.timeout');
    expect(ended !== null && canRetry(ended)).toBe(true);
  });

  test('connecté à 10 s : le guet se tait, même des minutes plus tard', async () => {
    const h = await callerConnecting();
    await tick(h, 10);
    h.linkState(h.links[0] as FakeLink, 'connected');
    await tick(h, 120);
    expect(h.call()?.phase.kind).toBe('connected');
    expect((h.links[0] as FakeLink).firstRestarts).toBe(0);
  });
});

describe('appelé qui a décroché', () => {
  test('offre jamais venue : fin à 30 s, pas avant', async () => {
    const h = await calleeAnswered();
    await tick(h, 28);
    expect(h.call()?.phase.kind).toBe('connecting');
    await tick(h, 2);
    expect(h.call()?.phase).toEqual({ kind: 'ended', reason: 'failed', detail: CONNECT_TIMEOUT });
    expect(h.names(h.requested)).toContain(CLIENT_EVENTS.CALL_END);
  });

  test('l\'offre vient à 20 s : l\'horloge de connexion naît au pas qui la voit (22 s) — relance à 34 s, échec à 48 s', async () => {
    const h = await calleeAnswered();
    await tick(h, 20);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    await tick(h, 10);
    expect(h.call()?.phase.kind).toBe('connecting');
    expect(h.links.every((link) => link.firstRestarts === 0)).toBe(true);
    await tick(h, 4);
    expect(h.links.reduce((sum, link) => sum + link.firstRestarts, 0)).toBe(1);
    await tick(h, 14);
    expect(h.call()?.phase).toEqual({ kind: 'ended', reason: 'failed', detail: CONNECT_TIMEOUT });
  });

  test('l\'appelé qui sonne (offre absente) n\'est pas surveillé', async () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED);
    await flush();
    await tick(h, 40);
    expect(h.call()?.phase.kind).toBe('incoming');
  });
});

describe('rejoignant d\'un appel en cours (iOS `rejoinActiveCall` : `.connecting`, moniteur armé, aucune attente d\'offre)', () => {
  test('aucun membre ne lui offre : l\'échec est dit à 25 s, pas avant', async () => {
    const h = await joiner();
    await tick(h, 24);
    expect(h.call()?.phase.kind).toBe('connecting');
    await tick(h, 2);
    expect(h.call()?.phase).toEqual({ kind: 'ended', reason: 'failed', detail: CONNECT_TIMEOUT });
    expect(h.names(h.requested)).toContain(CLIENT_EVENTS.CALL_END);
  });

  test('une REPRISE attend la grâce du serveur plus un battement (iOS `connectingFailBudget`) : 70 s, pas 25', async () => {
    const h = await joiner({ resuming: true });
    await tick(h, 68);
    expect(h.call()?.phase.kind).toBe('connecting');
    await tick(h, 2);
    expect(h.call()?.phase).toEqual({ kind: 'ended', reason: 'failed', detail: CONNECT_TIMEOUT });
  });
});
