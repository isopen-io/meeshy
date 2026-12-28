import { describe, expect, test } from 'bun:test';

import { createQualityLoop } from './call-quality-loop';

/**
 * HORS DE L'ÉTAT CONNECTÉ, RIEN DE LA QUALITÉ NE COMPTE (#26718) : pendant « Reconnexion… » le flux est figé, et un
 * relevé se lirait « excellent ». iOS garde tout le traitement derrière `callState == .connected`
 * (`CallManager+WebRTCDelegate.swift`). La sonde du lien muet (#24463), elle, continue.
 */

type Phase = { readonly kind: 'connected' };
type Encoding = Readonly<Record<string, unknown>>;

function setup() {
  const wire = { inbound: 0, lost: 0, outbound: 0, rtt: 40 };
  const writes: { audio: number; video: number } = { audio: 0, video: 0 };
  const sender = (kind: 'audio' | 'video') => {
    let encodings: readonly Encoding[] = [{ active: true }];
    return {
      getParameters: () => ({ transactionId: 't', encodings }),
      setParameters: async (parameters: { readonly encodings: readonly Encoding[] }) => {
        encodings = parameters.encodings;
        writes[kind] += 1;
      },
    };
  };
  const audio = sender('audio');
  const video = sender('video');
  const pc = {
    connectionState: 'connected',
    getTransceivers: () => [
      { receiver: { track: { kind: 'audio' } }, sender: audio },
      { receiver: { track: { kind: 'video' } }, sender: video },
    ],
    getStats: async () => {
      const entries = [
        { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: wire.rtt / 1000 },
        { type: 'inbound-rtp', kind: 'audio', packetsReceived: wire.inbound, packetsLost: wire.lost, bytesReceived: wire.inbound * 100 },
        { type: 'outbound-rtp', kind: 'audio', packetsSent: wire.outbound, bytesSent: wire.outbound * 100 },
      ];
      return { forEach: (fn: (entry: Encoding) => void) => entries.forEach(fn) };
    },
  } as unknown as RTCPeerConnection;
  let phase: Phase | null = { kind: 'connected' };
  let now = 0;
  const healed: string[] = [];
  const loop = createQualityLoop({ links: () => [['u1', pc]], wantsVideo: () => true, now: () => now, connection: () => phase, heal: (id) => void healed.push(id) });
  const tick = async (traffic: { readonly in?: number; readonly lost?: number; readonly out?: number } = { in: 100, out: 100 }) => {
    now += 2_000;
    wire.inbound += traffic.in ?? 0;
    wire.lost += traffic.lost ?? 0;
    wire.outbound += traffic.out ?? 0;
    return loop.tick();
  };
  return { wire, writes, healed, tick, cut: () => void (phase = null), back: () => void (phase = { kind: 'connected' }) };
}

describe('la boucle de qualité hors de l’état connecté (#26718)', () => {
  test('un relevé en reconnexion ne rend rien et ne réécrit ni palier ni plafond de voix', async () => {
    const h = setup();
    await h.tick();
    await h.tick();
    const before = { ...h.writes };
    h.cut();
    h.wire.rtt = 600;
    for (let i = 0; i < 6; i += 1) expect(await h.tick({ out: 100 })).toBeNull();
    expect(h.writes).toEqual(before);
  });

  test('ni survie ni profil n’avancent en reconnexion : un lien figé ne relâche pas le profil dégradé', async () => {
    const h = setup();
    h.wire.rtt = 600;
    await h.tick({ in: 80, lost: 20, out: 100 });
    const degraded = await h.tick({ in: 80, lost: 20, out: 100 });
    expect(degraded?.profile).toBe('degraded');
    h.cut();
    h.wire.rtt = 40;
    for (let i = 0; i < 20; i += 1) expect(await h.tick({ out: 100 })).toBeNull();
    h.back();
    h.wire.rtt = 600;
    await h.tick();
    expect((await h.tick({ in: 80, lost: 20, out: 100 }))?.profile).toBe('degraded');
  });

  test('au retour, le saut des compteurs n’est pas lu comme une perte : le premier relevé n’est qu’une base', async () => {
    const h = setup();
    await h.tick();
    h.cut();
    await h.tick({ out: 100 });
    h.back();
    expect(await h.tick({ in: 10, lost: 400, out: 100 })).toBeNull();
    const next = await h.tick();
    expect(next?.total.packetLoss).toBe(0);
    expect(next?.total.bytesReceived).toBe(21_000);
  });

  test('une coupure passée entre deux relevés se reconnaît aussi : la phase connectée a changé', async () => {
    const h = setup();
    await h.tick();
    h.cut();
    h.back();
    expect(await h.tick({ in: 10, lost: 400, out: 100 })).toBeNull();
    expect((await h.tick())?.total.packetLoss).toBe(0);
  });

  test('la sonde du lien muet continue hors de l’état connecté (#24463)', async () => {
    const h = setup();
    h.cut();
    for (let i = 0; i < 8; i += 1) await h.tick({ out: 100 });
    expect(h.healed).toEqual(['u1']);
  });
});
