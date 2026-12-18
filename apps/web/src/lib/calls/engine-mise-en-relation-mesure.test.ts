import { describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, ME, PEER, stream, track, type FakeLink } from '@/test-support/call-engine-harness';

import { createTelemetry, markAnswered, markFirstMedia, markNegotiating, markConnected } from './call-analytics';
import { analyticsPayload } from './call-analytics-report';

const JOINED = { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } };
const ANSWER = { callId: 'call-1', signal: { type: 'answer', from: PEER, to: ME, sdp: 'v=0', negotiationId: 1 } };
const context = { callId: '507f1f77bcf86cd799439099', isVideo: false, endReason: 'local', platform: 'web', deviceModel: 'x', now: 100_000 } as const;
const reportOf = (h: ReturnType<typeof harness>) => h.emitted.find(([event]) => event === CLIENT_EVENTS.CALL_ANALYTICS)?.[1] as Record<string, number>;

describe('la mise en relation se mesure depuis les bons instants (#12236)', () => {
  test('appelant : l’arrivée de l’appelé pendant la sonnerie ne déplace pas l’ancre, la réponse SDP la pose', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.advance(8_000);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
    h.advance(1_000);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, ANSWER);
    await flush();
    h.advance(500);
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.engine.hangup();
    expect(reportOf(h)).toMatchObject({ setupTimeMs: 9_500, negotiationTimeMs: 500 });
  });

  test('appelant : sans réponse SDP, la négociation retombe sur le décroché, jamais sur la sonnerie', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.advance(8_000);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
    h.advance(700);
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.engine.hangup();
    expect(reportOf(h)).toMatchObject({ negotiationTimeMs: 700 });
  });

  test('décroché → premier média : la première piste distante, une fois', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.advance(5_000);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
    h.advance(300);
    (h.links[0] as FakeLink).deps.onRemoteStream(stream([track('audio')]));
    h.advance(900);
    (h.links[0] as FakeLink).deps.onRemoteStream(stream([track('video')]));
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.engine.hangup();
    expect(reportOf(h)).toMatchObject({ firstMediaTimeMs: 300 });
  });

  test('aucun média reçu : -1', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.advance(60_000);
    expect(reportOf(h)).toMatchObject({ firstMediaTimeMs: -1 });
  });

  test('ordre initié ≤ sonnerie ≤ décroché ≤ négociation ≤ connecté, pour l’appelant', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.advance(2_000);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
    h.advance(100);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, ANSWER);
    await flush();
    h.advance(100);
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.engine.hangup();
    const r = reportOf(h);
    expect(r.setupTimeMs).toBeGreaterThanOrEqual(r.negotiationTimeMs ?? 0);
    expect(r.negotiationTimeMs).toBe(100);
  });
});

describe('l’accumulateur garde l’ordre des jalons (#12236)', () => {
  test('chaque jalon garde son premier instant', () => {
    const t = [(x: ReturnType<typeof createTelemetry>) => markAnswered(x, 10), (x: ReturnType<typeof createTelemetry>) => markAnswered(x, 99), (x: ReturnType<typeof createTelemetry>) => markNegotiating(x, 20), (x: ReturnType<typeof createTelemetry>) => markFirstMedia(x, 35), (x: ReturnType<typeof createTelemetry>) => markFirstMedia(x, 80), (x: ReturnType<typeof createTelemetry>) => markConnected(x, 50)].reduce((acc, step) => step(acc), createTelemetry(0));
    expect([t.answeredAt, t.negotiatingAt, t.firstMediaAt, t.connectedAt]).toEqual([10, 20, 35, 50]);
    expect(analyticsPayload(t, context)).toMatchObject({ negotiationTimeMs: 30, firstMediaTimeMs: 25 });
  });

  test('une piste arrivée avant le décroché (flux tenu pendant la sonnerie) rapporte 0, jamais un négatif', () => {
    const t = markAnswered(markFirstMedia(createTelemetry(0), 5), 40);
    expect(analyticsPayload(t, context).firstMediaTimeMs).toBe(0);
  });
});
