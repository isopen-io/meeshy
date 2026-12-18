import { describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, ME, PEER, silentTrack, stream, track, type FakeLink } from '@/test-support/call-engine-harness';

import { createTelemetry, markConnected, markFirstMedia, markNegotiating } from './call-analytics';
import { analyticsPayload } from './call-analytics-report';

/**
 * LA MISE EN RELATION SE MESURE DEPUIS LES BONS INSTANTS (#12236).
 *
 * Depuis #24457, l'appelé rejoint la salle DÈS LA SONNERIE (`onRing`) : chez
 * l'appelant, `call:participant-joined` arrive donc pendant que ça sonne, et
 * seule la RÉPONSE SDP (gardée par l'appelé jusqu'au décroché) dit le décroché.
 * Le premier média est le premier paquet RTP (`unmute`), jamais `ontrack`, qui
 * part dès la description appliquée, y compris pour une ligne réservée vide.
 */

const JOINED = { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } };
const ANSWER = { callId: 'call-1', signal: { type: 'answer', from: PEER, to: ME, sdp: 'v=0', negotiationId: 1 } };
const INITIATED = { callId: 'call-9', conversationId: 'c-1', mode: 'p2p', type: 'audio', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [], iceServers: [] };
const OFFER = { callId: 'call-9', signal: { type: 'offer', from: PEER, to: ME, sdp: 'v=0', negotiationId: 1 } };
const context = { callId: '507f1f77bcf86cd799439099', isVideo: false, endReason: 'local', platform: 'web', deviceModel: 'x', now: 100_000 } as const;
const reportOf = (h: ReturnType<typeof harness>) => h.emitted.find(([event]) => event === CLIENT_EVENTS.CALL_ANALYTICS)?.[1] as Record<string, number>;

const ringsThenAnswers = async (h: ReturnType<typeof harness>, { ring, pickUp }: { readonly ring: number; readonly pickUp: number }): Promise<FakeLink> => {
  await h.engine.start(DIRECT);
  h.advance(ring);
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
  h.advance(pickUp);
  h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, ANSWER);
  await flush();
  return h.links[0] as FakeLink;
};

describe('appelant : le décroché est la réponse SDP, jamais l’arrivée de l’appelé (#12236)', () => {
  test('l’arrivée de l’appelé pendant la sonnerie ne pose pas l’ancre, la réponse SDP la pose', async () => {
    const h = harness();
    const link = await ringsThenAnswers(h, { ring: 8_000, pickUp: 1_000 });
    h.advance(500);
    h.linkState(link, 'connected');
    h.engine.hangup();
    expect(reportOf(h)).toMatchObject({ setupTimeMs: 9_500, negotiationTimeMs: 500 });
  });

  test('décroché → premier média se compte depuis la réponse SDP, pas depuis l’arrivée de l’appelé', async () => {
    const h = harness();
    const link = await ringsThenAnswers(h, { ring: 8_000, pickUp: 4_000 });
    const voice = silentTrack('audio');
    link.deps.onRemoteStream(stream([voice]));
    h.advance(700);
    voice.receivePacket();
    h.linkState(link, 'connected');
    h.engine.hangup();
    expect(reportOf(h)).toMatchObject({ firstMediaTimeMs: 700 });
  });
});

describe('le premier média est le premier paquet reçu, jamais la piste annoncée (#12236)', () => {
  test('une piste muette (la ligne vidéo réservée d’un appel audio) ne compte pas : -1', async () => {
    const h = harness();
    const link = await ringsThenAnswers(h, { ring: 2_000, pickUp: 100 });
    link.deps.onRemoteStream(stream([silentTrack('video')]));
    h.advance(3_000);
    h.engine.hangup();
    expect(reportOf(h)).toMatchObject({ firstMediaTimeMs: -1 });
  });

  test('la première piste qui reçoit gagne, une fois', async () => {
    const h = harness();
    const link = await ringsThenAnswers(h, { ring: 5_000, pickUp: 100 });
    const camera = silentTrack('video');
    const voice = silentTrack('audio');
    link.deps.onRemoteStream(stream([camera, voice]));
    h.advance(300);
    voice.receivePacket();
    h.advance(900);
    camera.receivePacket();
    h.linkState(link, 'connected');
    h.engine.hangup();
    expect(reportOf(h)).toMatchObject({ firstMediaTimeMs: 300 });
  });

  test('une piste qui reçoit déjà compte dès qu’elle arrive', async () => {
    const h = harness();
    const link = await ringsThenAnswers(h, { ring: 1_000, pickUp: 100 });
    h.advance(250);
    link.deps.onRemoteStream(stream([track('audio')]));
    h.engine.hangup();
    expect(reportOf(h)).toMatchObject({ firstMediaTimeMs: 250 });
  });

  test('aucun média reçu : -1', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.advance(60_000);
    expect(reportOf(h)).toMatchObject({ firstMediaTimeMs: -1 });
  });
});

describe('appelé : le décroché est le geste, même quand l’offre a été gardée pendant la sonnerie (#12236)', () => {
  test('la piste annoncée pendant la sonnerie ne compte qu’à son premier paquet, après le décroché', async () => {
    const h = harness({ ringWarmup: true, mediaGranted: async () => true });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    const voice = silentTrack('audio');
    (h.links[0] as FakeLink).deps.onRemoteStream(stream([voice]));
    h.advance(6_000);
    await h.engine.accept();
    h.advance(250);
    voice.receivePacket();
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.engine.hangup();
    expect(reportOf(h)).toMatchObject({ firstMediaTimeMs: 250, negotiationTimeMs: 250 });
  });
});

describe('l’accumulateur garde l’ordre des instants (#12236)', () => {
  test('initié ≤ décroché ≤ premier média ≤ connecté : chaque instant garde sa première valeur', () => {
    const steps = [(t: ReturnType<typeof createTelemetry>) => markNegotiating(t, 20), (t: ReturnType<typeof createTelemetry>) => markNegotiating(t, 99), (t: ReturnType<typeof createTelemetry>) => markFirstMedia(t, 35), (t: ReturnType<typeof createTelemetry>) => markFirstMedia(t, 80), (t: ReturnType<typeof createTelemetry>) => markConnected(t, 50)];
    const t = steps.reduce((acc, step) => step(acc), createTelemetry(0));
    expect([t.startedAt, t.negotiatingAt, t.firstMediaAt, t.connectedAt]).toEqual([0, 20, 35, 50]);
    expect(analyticsPayload(t, context)).toMatchObject({ setupTimeMs: 50, negotiationTimeMs: 30, firstMediaTimeMs: 15 });
  });

  test('un premier média antérieur au décroché rapporte 0, jamais un négatif', () => {
    const t = markNegotiating(markFirstMedia(createTelemetry(0), 5), 40);
    expect(analyticsPayload(t, context).firstMediaTimeMs).toBe(0);
  });
});
