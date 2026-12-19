import { describe, expect, test } from 'bun:test';

import { createQualityLoop } from './call-quality-loop';

type Wire = { state: string; inbound: number; outbound: number; failing: boolean };

const fakeConnection = (wire: Wire): RTCPeerConnection => {
  const entries = () => [
    { type: 'inbound-rtp', kind: 'audio', packetsReceived: wire.inbound, bytesReceived: wire.inbound * 100 },
    { type: 'outbound-rtp', kind: 'audio', packetsSent: wire.outbound, bytesSent: wire.outbound * 100 },
  ];
  const getStats = async () => {
    if (wire.failing) throw new Error('getStats');
    return { forEach: (fn: (entry: Record<string, unknown>) => void) => entries().forEach(fn) };
  };
  return { get connectionState() { return wire.state; }, getStats } as unknown as RTCPeerConnection;
};

function setup(options: { readonly silent?: boolean } = {}) {
  const wire: Wire = { state: 'connected', inbound: 0, outbound: 0, failing: false };
  const current = { pc: fakeConnection(wire) };
  let now = 0;
  const healed: string[] = [];
  const loop = createQualityLoop({ links: () => [['u1', current.pc]], wantsVideo: () => false, now: () => now, peerSilent: () => options.silent === true, heal: (id) => void healed.push(id) });
  const tick = async (ms: number, traffic: { readonly in?: number; readonly out?: number } = { out: 50 }) => {
    now += ms;
    wire.inbound += traffic.in ?? 0;
    wire.outbound += traffic.out ?? 0;
    await loop.tick();
  };
  const ticks = async (count: number) => {
    for (let i = 0; i < count; i += 1) await tick(2_000);
  };
  const rejoin = () => void (current.pc = fakeConnection(wire));
  return { wire, healed, tick, ticks, rejoin };
}

describe('la boucle de qualité soigne le lien muet (#24463)', () => {
  test('des paquets entrants : sain, aucune relance', async () => {
    const { healed, tick } = setup();
    for (let i = 0; i < 5; i += 1) await tick(2_000, { in: 50, out: 50 });
    expect(healed).toEqual([]);
  });

  test('zéro entrant après la grâce : une relance, pas deux', async () => {
    const { healed, ticks } = setup();
    await ticks(8);
    expect(healed).toEqual(['u1']);
  });

  test('nouvelle époque : réarmée, mais la relance reste dépensée pour ce lien (iOS #8270)', async () => {
    const { wire, healed, tick, ticks } = setup();
    await ticks(4);
    wire.state = 'disconnected';
    await tick(2_000);
    wire.state = 'connected';
    await ticks(6);
    expect(healed).toEqual(['u1']);
  });

  test('un relevé manqué ne rend pas la relance dépensée', async () => {
    const { wire, healed, tick, ticks } = setup();
    await ticks(4);
    wire.failing = true;
    await tick(2_000);
    wire.failing = false;
    await ticks(6);
    expect(healed).toEqual(['u1']);
  });

  test('le pair revient sur un NOUVEAU lien : ce lien a sa propre relance', async () => {
    const { healed, ticks, rejoin } = setup();
    await ticks(4);
    rejoin();
    await ticks(4);
    expect(healed).toEqual(['u1', 'u1']);
  });

  test('pair muet déclaré : rien', async () => {
    const { healed, ticks } = setup({ silent: true });
    await ticks(8);
    expect(healed).toEqual([]);
  });
});
