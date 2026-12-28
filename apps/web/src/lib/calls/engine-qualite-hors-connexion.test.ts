import { describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, harness, PEER, type FakeLink } from '@/test-support/call-engine-harness';

import type { QualityTick } from './call-quality-loop';

/** Hors de `connected`, le moteur ne montre, ne compte et ne rapporte aucune qualité (#26718, iOS `didCollectStats`). */

const tickAt = (level: 'good' | 'poor'): QualityTick => ({ total: { level, ladder: level, packetLoss: 1, rtt: 120, jitter: 8, audioKbps: 32, videoKbps: 480, bytesSent: 10_000, bytesReceived: 20_000 }, stage: 'sending', codec: 'opus', profile: 'wifi', audioBitrate: 32_000, path: 'direct' });
const JOINED = { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } };

const reports = (h: ReturnType<typeof harness>) => h.emitted.filter(([event]) => event === CLIENT_EVENTS.CALL_QUALITY_REPORT);

const connected = async (quality: () => QualityTick | null) => {
  const h = harness({ quality });
  await h.engine.start(DIRECT);
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
  h.linkState(h.links[0] as FakeLink, 'connected');
  return h;
};

describe('la qualité d’un appel en reconnexion (#26718)', () => {
  test('ni niveau affiché ni call:quality-report ; au retour les relevés reprennent', async () => {
    let next: QualityTick = tickAt('poor');
    const h = await connected(() => next);
    await h.sampleQuality();
    const link = h.links[0] as FakeLink;
    const shown = h.call()?.quality;
    const sent = reports(h).length;
    expect(shown?.level).toBe('poor');
    h.linkState(link, 'reconnecting');
    next = tickAt('good');
    h.advance(10_000);
    await h.sampleQuality();
    expect(h.call()?.quality).toEqual(shown as NonNullable<typeof shown>);
    expect(reports(h)).toHaveLength(sent);
    h.linkState(link, 'connected');
    h.advance(10_000);
    await h.sampleQuality();
    expect(h.call()?.quality?.level).toBe('good');
    expect(reports(h)).toHaveLength(sent + 1);
  });

  test('la boucle reçoit la phase connectée : absente en reconnexion, nouvelle au retour', async () => {
    const h = await connected(() => tickAt('good'));
    const link = h.links[0] as FakeLink;
    const first = h.qualityDeps()?.connection?.();
    expect(first).toEqual({ kind: 'connected' });
    h.engine.toggleMic();
    expect(h.qualityDeps()?.connection?.()).toBe(first as object);
    h.linkState(link, 'reconnecting');
    expect(h.qualityDeps()?.connection?.()).toBeNull();
    h.linkState(link, 'connected');
    expect(h.qualityDeps()?.connection?.()).not.toBe(first as object);
  });
});
