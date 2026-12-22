import { describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, harness, PEER, type FakeLink } from '@/test-support/call-engine-harness';

import type { QualityTick } from './call-quality-loop';

/**
 * UN APPEL EN COURS RAPPORTE CHAQUE MINUTE (#25370) : un onglet fermé, rechargé ou tué ne passe pas par
 * `finish`, et sans instantané l'appel n'a aucun rapport. iOS (`startAnalyticsSnapshots`) et Android
 * (`CallAnalyticsController`) envoient `endReason: 'in_progress'` toutes les 60 s ; le web les rejoint.
 */

const tick: QualityTick = { total: { level: 'good', ladder: 'good', packetLoss: 1, rtt: 120, jitter: 8, audioKbps: 32, videoKbps: 480, bytesSent: 10_000, bytesReceived: 20_000 }, stage: 'sending', codec: 'opus', profile: 'wifi', audioBitrate: 32_000, path: 'direct' };
const JOINED = { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } };

const analytics = (h: ReturnType<typeof harness>) => h.emitted.filter(([event]) => event === CLIENT_EVENTS.CALL_ANALYTICS).map(([, payload]) => payload as { endReason: string; callId: string; durationSeconds: number });
const reasons = (h: ReturnType<typeof harness>): string[] => analytics(h).map((payload) => payload.endReason);

const ticking = async (h: ReturnType<typeof harness>, seconds: number): Promise<void> => {
  for (let elapsed = 0; elapsed < seconds; elapsed += 2) {
    h.advance(2_000);
    await h.sampleQuality();
  }
};

const connected = async () => {
  const h = harness({ quality: () => tick });
  await h.engine.start(DIRECT);
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
  h.linkState(h.links[0] as FakeLink, 'connected');
  return h;
};

describe('l’instantané « in_progress » d’un appel connecté (#25370)', () => {
  test('rien avant 60 s, un instantané à 60 s', async () => {
    const h = await connected();
    await ticking(h, 58);
    expect(analytics(h)).toHaveLength(0);
    await ticking(h, 2);
    expect(reasons(h)).toEqual(['in_progress']);
    expect(analytics(h)[0]).toMatchObject({ callId: 'call-1', durationSeconds: 60 });
  });

  test('120 s : deux instantanés, jamais deux dans la même minute', async () => {
    const h = await connected();
    await ticking(h, 120);
    expect(reasons(h)).toEqual(['in_progress', 'in_progress']);
  });

  test('raccrocher avant 60 s : le rapport final seul', async () => {
    const h = await connected();
    await ticking(h, 30);
    h.engine.hangup();
    expect(reasons(h)).toEqual(['local']);
  });

  test('raccrocher après un instantané : le rapport final part toujours, en dernier', async () => {
    const h = await connected();
    await ticking(h, 70);
    h.engine.hangup();
    expect(reasons(h)).toEqual(['in_progress', 'local']);
  });

  test('l’instantané porte les mêmes champs que le rapport final', async () => {
    const h = await connected();
    await ticking(h, 60);
    h.engine.hangup();
    const [snapshot, final] = analytics(h);
    expect(Object.keys(snapshot as object).sort()).toEqual(Object.keys(final as object).sort());
  });

  test('rien après ended : plus de minuterie, aucune émission en retard', async () => {
    const h = await connected();
    h.engine.hangup();
    h.advance(180_000);
    await h.sampleQuality();
    expect(reasons(h)).toEqual(['local']);
  });

  test('rien en sonnerie ni en connexion', async () => {
    const h = harness({ quality: () => tick });
    await h.engine.start(DIRECT);
    h.advance(30_000);
    await h.sampleQuality();
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
    h.advance(50_000);
    await h.sampleQuality();
    expect(h.call()?.phase.kind).not.toBe('connected');
    expect(reasons(h)).not.toContain('in_progress');
  });

  test('rien pendant une reconnexion (stats gelées) : la fenêtre est SAUTÉE, pas rattrapée au retour (iOS « sauter la fenêtre, pas la task »)', async () => {
    const h = await connected();
    const link = h.links[0] as FakeLink;
    await ticking(h, 50);
    h.linkState(link, 'reconnecting');
    expect(h.call()?.phase.kind).toBe('reconnecting');
    await ticking(h, 20);
    expect(analytics(h)).toHaveLength(0);
    h.linkState(link, 'connected');
    await ticking(h, 2);
    expect(analytics(h)).toHaveLength(0);
    await ticking(h, 48);
    expect(reasons(h)).toEqual(['in_progress']);
    expect(analytics(h)[0]).toMatchObject({ durationSeconds: 120 });
  });

  test('un relevé sans statistiques ne retient pas l’instantané : la minute part quand même (iOS l’émet sans regarder les stats)', async () => {
    let stats: QualityTick | null = tick;
    const h = harness({ quality: () => stats });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED);
    h.linkState(h.links[0] as FakeLink, 'connected');
    await ticking(h, 58);
    stats = null;
    await ticking(h, 2);
    expect(reasons(h)).toEqual(['in_progress']);
  });

  test('le débit reste sous CALL_ANALYTICS (10 par minute) : un instantané par minute révolue', async () => {
    const h = await connected();
    await ticking(h, 600);
    expect(analytics(h)).toHaveLength(10);
  });
});
