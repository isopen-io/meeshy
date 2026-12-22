import { describe, expect, test } from 'bun:test';

import { profiledEncoding } from './call-data-profile';
import { TIER_ENCODING } from './call-quality';
import type { PathProfile } from './call-data-profile';
import { qualityReport } from './call-analytics-report';
import { createQualityLoop } from './call-quality-loop';
import { FREEZE_AFTER_MS, RESUME_AFTER_MS } from './call-survival';

type Encoding = Readonly<Record<string, unknown>>;

type FakeSender = { readonly kind: 'audio' | 'video'; encodings: readonly Encoding[]; readonly sets: Encoding[][]; preference: unknown };

type Network = { loss: number; rtt: number; relay?: boolean; refusePreference?: boolean; estimate?: number; uplinkLoss?: number; jitter?: number };

function fakeConnection(network: Network) {
  const senders: Record<'audio' | 'video', FakeSender> = {
    audio: { kind: 'audio', encodings: [{ active: true }], sets: [], preference: undefined },
    video: { kind: 'video', encodings: [{ active: true, rid: 'f' }], sets: [], preference: undefined },
  };
  let received = 0;
  let lost = 0;
  const sender = (fake: FakeSender) => ({
    getParameters: () => ({ transactionId: 't', encodings: fake.encodings }),
    setParameters: async (parameters: { readonly encodings: readonly Encoding[]; readonly degradationPreference?: unknown }) => {
      if (network.refusePreference === true && parameters.degradationPreference !== undefined) throw Object.assign(new Error('unsupported'), { name: 'InvalidModificationError' });
      fake.encodings = parameters.encodings;
      fake.preference = parameters.degradationPreference;
      fake.sets.push([...parameters.encodings]);
    },
  });
  const connection = {
    getTransceivers: () => (['audio', 'video'] as const).map((kind) => ({ receiver: { track: { kind } }, sender: sender(senders[kind]) })),
    getStats: async () => {
      received += 100;
      lost += Math.round((100 * network.loss) / (100 - network.loss));
      const entries = [
        { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: network.rtt / 1000, localCandidateId: 'l1', ...(network.estimate === undefined ? {} : { availableOutgoingBitrate: network.estimate }) },
        ...(network.uplinkLoss === undefined ? [] : [{ type: 'remote-inbound-rtp', kind: 'video', roundTripTime: network.rtt / 1000, fractionLost: network.uplinkLoss / 100 }]),
        { type: 'local-candidate', id: 'l1', candidateType: network.relay === true ? 'relay' : 'srflx' },
        { type: 'inbound-rtp', kind: 'audio', packetsReceived: received, packetsLost: lost, bytesReceived: received * 100, jitter: (network.jitter ?? 10) / 1000, codecId: 'a' },
        { type: 'outbound-rtp', kind: 'video', bytesSent: 10, codecId: 'v' },
        { type: 'codec', id: 'a', mimeType: 'audio/opus' },
        { type: 'codec', id: 'v', mimeType: 'video/VP8' },
      ];
      return { forEach: (fn: (entry: Encoding) => void) => entries.forEach(fn) };
    },
  };
  return { connection: connection as unknown as RTCPeerConnection, senders };
}

function harness(options: { readonly wantsVideo?: () => boolean; readonly profile?: () => PathProfile; readonly sharingScreen?: () => boolean } = {}) {
  let now = 0;
  const peers = new Map<string, ReturnType<typeof fakeConnection>>();
  const networks = new Map<string, Network>();
  const add = (userId: string, refusePreference = false) => {
    const network: Network = { loss: 0, rtt: 40, refusePreference };
    networks.set(userId, network);
    peers.set(userId, fakeConnection(network));
  };
  const loop = createQualityLoop({
    links: () => [...peers.entries()].map(([userId, peer]) => [userId, peer.connection] as const),
    wantsVideo: options.wantsVideo ?? (() => true),
    now: () => now,
    ...(options.profile === undefined ? {} : { profile: options.profile }),
    ...(options.sharingScreen === undefined ? {} : { sharingScreen: options.sharingScreen }),
  });
  const advance = async (ms: number) => {
    const ticks = [];
    for (let elapsed = 0; elapsed < ms; elapsed += 2_000) {
      now += 2_000;
      ticks.push(await loop.tick());
    }
    return ticks;
  };
  return { add, peers, networks, loop, advance, remove: (userId: string) => peers.delete(userId) };
}

const lastVideo = (peer: ReturnType<typeof fakeConnection>) => peer.senders.video.encodings[0];

/** La vidéo part en priorité réseau haute, comme sur iOS (#19775). */
const sent = (encoding: object) => ({ rid: 'f', networkPriority: 'high', ...encoding });

/** Ce que reçoit un lien Wi-Fi à ce palier : le profil (1,5 Mb/s, 30 i/s) plafonne le palier, comme sur iOS. */
const wifiTier = (tier: keyof typeof TIER_ENCODING) => sent(profiledEncoding(TIER_ENCODING[tier], 'wifi'));

describe('la boucle de qualité d’un appel (#8047)', () => {
  test('chaque pair reçoit le palier de SON lien, sans toucher aux autres', async () => {
    const h = harness();
    h.add('a');
    h.add('b');
    const bNet = h.networks.get('b');
    if (bNet !== undefined) bNet.rtt = 350;
    await h.advance(4_000);
    expect(lastVideo(h.peers.get('a') as ReturnType<typeof fakeConnection>)).toEqual(wifiTier('excellent'));
    expect(lastVideo(h.peers.get('b') as ReturnType<typeof fakeConnection>)).toEqual(wifiTier('fair'));
  });

  test('un palier inchangé n’est pas réappliqué à chaque relevé', async () => {
    const h = harness();
    h.add('a');
    await h.advance(20_000);
    expect(h.peers.get('a')?.senders.video.sets.length).toBe(1);
  });

  test('l’audio passe en priorité haute sur chaque lien', async () => {
    const h = harness();
    h.add('a');
    await h.advance(2_000);
    expect(h.peers.get('a')?.senders.audio.encodings[0]).toMatchObject({ priority: 'high', networkPriority: 'high' });
  });

  test('un réseau très dégradé gèle la vidéo à 2 i/s SANS la suspendre (piste toujours active) ; le retour du réseau la rend', async () => {
    const h = harness();
    h.add('a');
    const peer = h.peers.get('a') as ReturnType<typeof fakeConnection>;
    const network = h.networks.get('a') as { loss: number; rtt: number };
    await h.advance(2_000);
    network.loss = 20;
    network.rtt = 600;
    const frozen = await h.advance(FREEZE_AFTER_MS + 2_000);
    expect(frozen.at(-1)?.stage).toBe('frozen');
    expect(lastVideo(peer)).toMatchObject({ active: true, maxFramerate: 2 });
    expect(peer.senders.video.preference).toBe('maintain-resolution');
    const held = await h.advance(60_000);
    expect(held.at(-1)?.stage).toBe('frozen');
    expect(peer.senders.video.sets.every((encodings) => encodings.every((encoding) => encoding.active !== false))).toBe(true);
    expect(lastVideo(peer)).toMatchObject({ active: true, maxFramerate: 2 });
    network.loss = 0;
    network.rtt = 40;
    const resumed = await h.advance(RESUME_AFTER_MS + 2_000);
    expect(resumed.at(-1)?.stage).toBe('sending');
    expect(lastVideo(peer)).toMatchObject({ active: true, maxFramerate: 30 });
    expect(peer.senders.audio.sets.every((encodings) => encodings.every((encoding) => encoding.active !== false))).toBe(true);
  });

  test('caméra coupée pendant le gel : l’encodage est rendu neutre, la caméra rallumée émet', async () => {
    let wants = true;
    const h = harness({ wantsVideo: () => wants });
    h.add('a');
    const network = h.networks.get('a') as { loss: number; rtt: number };
    network.loss = 30;
    await h.advance(FREEZE_AFTER_MS + 2_000);
    expect(lastVideo(h.peers.get('a') as ReturnType<typeof fakeConnection>)).toMatchObject({ active: true, maxFramerate: 2 });
    wants = false;
    const [tick] = await h.advance(2_000);
    expect(tick?.stage).toBe('sending');
    expect(lastVideo(h.peers.get('a') as ReturnType<typeof fakeConnection>)).toMatchObject({ active: true });
  });

  test('un relevé lent n’en chevauche pas un autre : le second rend null, la survie n’avance qu’une fois', async () => {
    const h = harness();
    h.add('a');
    const [first, second] = await Promise.all([h.loop.tick(), h.loop.tick()]);
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(await h.loop.tick()).not.toBeNull();
  });

  test('le relevé rend le total, le niveau et le codec reçu ; sans lien, rien', async () => {
    const h = harness();
    expect(await h.loop.tick()).toBeNull();
    h.add('a');
    const [tick] = await h.advance(2_000);
    expect(tick?.total.level).toBe('excellent');
    expect(tick?.codec).toBe('opus');
  });

  test('le rapport `call:quality-report` suit le schéma de la passerelle (horodatage ISO, débits par nature)', () => {
    const report = qualityReport('c1', { level: 'fair', ladder: 'fair', packetLoss: 4.2, rtt: 312.4, jitter: 20, audioKbps: 30, videoKbps: 400, bytesSent: 10, bytesReceived: 20 }, 0);
    expect(report).toEqual({ callId: 'c1', stats: { level: 'fair', packetLoss: 4.2, rtt: 312, jitter: 20, bitrate: { audio: 30, video: 400 }, bytesSent: 10, bytesReceived: 20, timestamp: '1970-01-01T00:00:00.000Z' } });
  });

  test('le profil de données plafonne la vidéo et dit sa préférence de dégradation (#8697)', async () => {
    const h = harness({ profile: () => 'cellular' });
    h.add('a');
    const [tick] = await h.advance(2_000);
    const peer = h.peers.get('a') as ReturnType<typeof fakeConnection>;
    expect(lastVideo(peer)).toEqual(sent(profiledEncoding(TIER_ENCODING.excellent, 'cellular')));
    expect(peer.senders.video.preference).toBe('maintain-framerate');
    expect(tick?.profile).toBe('cellular');
  });

  test('l’audio est borné par le profil, descend à 16 kb/s sur un lien mauvais et remonte avec lui (#8697)', async () => {
    const h = harness({ profile: () => 'cellular' });
    h.add('a');
    const peer = h.peers.get('a') as ReturnType<typeof fakeConnection>;
    const network = h.networks.get('a') as { loss: number; rtt: number };
    const [first] = await h.advance(2_000);
    expect(peer.senders.audio.encodings[0]).toMatchObject({ priority: 'high', maxBitrate: 24_000 });
    expect(first?.audioBitrate).toBe(24_000);
    network.loss = 20;
    await h.advance(2_000);
    expect(peer.senders.audio.encodings[0]).toMatchObject({ priority: 'high', maxBitrate: 16_000 });
    network.loss = 0;
    await h.advance(2_000);
    expect(peer.senders.audio.encodings[0]).toMatchObject({ maxBitrate: 24_000 });
    const sets = peer.senders.audio.sets.length;
    await h.advance(6_000);
    expect(peer.senders.audio.sets.length).toBe(sets);
  });

  test('un profil qui change en cours d’appel réapplique la vidéo sans attendre un changement de palier (#8697)', async () => {
    let profile: PathProfile = 'wifi';
    const h = harness({ profile: () => profile });
    h.add('a');
    await h.advance(2_000);
    profile = 'economy';
    await h.advance(2_000);
    const peer = h.peers.get('a') as ReturnType<typeof fakeConnection>;
    expect(lastVideo(peer)).toEqual(sent(profiledEncoding(TIER_ENCODING.excellent, 'economy')));
    expect(peer.senders.video.preference).toBe('maintain-resolution');
    expect(peer.senders.audio.encodings[0]).toMatchObject({ maxBitrate: 20_000 });
  });

  test('le relevé dit si le média passe par un relais (#8698)', async () => {
    const h = harness();
    h.add('a');
    const [direct] = await h.advance(2_000);
    expect(direct?.path).toBe('direct');
    (h.networks.get('a') as { relay?: boolean }).relay = true;
    const [relayed] = await h.advance(2_000);
    expect(relayed?.path).toBe('relay');
    expect(relayed?.profile).toBe('wifi');
  });

  test('le relevé porte, par pair, les compteurs de gels, de limitation et la route élue, lus sur le MÊME getStats (#19876)', async () => {
    const h = harness();
    h.add('a');
    h.add('b');
    (h.networks.get('b') as { relay?: boolean }).relay = true;
    const [tick] = await h.advance(2_000);
    expect(tick?.media?.a?.candidateType).toBe('srflx');
    expect(tick?.media?.b?.candidateType).toBe('relay');
    expect(tick?.media?.a?.freezeCount).toBeNull();
  });

  test('un navigateur qui refuse la préférence de dégradation reçoit quand même le plafond du profil, une seule fois (#8697)', async () => {
    const h = harness({ profile: () => 'cellular' });
    h.add('a', true);
    await h.advance(2_000);
    const peer = h.peers.get('a') as ReturnType<typeof fakeConnection>;
    expect(lastVideo(peer)).toEqual(sent(profiledEncoding(TIER_ENCODING.excellent, 'cellular')));
    const sets = peer.senders.video.sets.length;
    await h.advance(6_000);
    expect(peer.senders.video.sets.length).toBe(sets);
  });

  test('une forte latence fait descendre l\u2019image comme sur iOS : 420 ms est « fair », 800 kb/s, 480p (#24467)', async () => {
    const h = harness();
    h.add('a');
    const network = h.networks.get('a') as Network;
    network.rtt = 420;
    network.estimate = 3_000_000;
    await h.advance(10_000);
    expect(lastVideo(h.peers.get('a') as ReturnType<typeof fakeConnection>)).toEqual(wifiTier('fair'));
  });

  test('la frontière : 300 ms garde « good », 301 ms passe à « fair » — sur un palier autre que le premier (#24467)', async () => {
    const h = harness();
    h.add('a');
    h.add('b');
    (h.networks.get('a') as Network).rtt = 300;
    (h.networks.get('b') as Network).rtt = 301;
    await h.advance(2_000);
    await h.advance(2_000);
    expect(lastVideo(h.peers.get('a') as ReturnType<typeof fakeConnection>)).toEqual(wifiTier('good'));
    expect(lastVideo(h.peers.get('b') as ReturnType<typeof fakeConnection>)).toEqual(wifiTier('fair'));
  });

  test('l\u2019estimation de débit ne contraint rien avant 30 s : elle monte encore (#24467)', async () => {
    const h = harness();
    h.add('a');
    (h.networks.get('a') as Network).estimate = 100_000;
    await h.advance(28_000);
    expect(lastVideo(h.peers.get('a') as ReturnType<typeof fakeConnection>)).toEqual(wifiTier('excellent'));
  });

  test('sans vidéo envoyée, l\u2019estimation de débit (64 kb/s d\u2019un appel audio) ne dégrade jamais le niveau (#24467)', async () => {
    const h = harness({ wantsVideo: () => false });
    h.add('a');
    (h.networks.get('a') as Network).estimate = 64_000;
    const ticks = await h.advance(40_000);
    expect(ticks.at(-1)?.total.ladder).toBe('excellent');
    expect(ticks.at(-1)?.profile).toBe('wifi');
  });

  test('un débit estimé faible, une fois convergé, fait descendre l\u2019image — sans qu\u2019un relevé isolé la fasse clignoter (#19775, #24467)', async () => {
    const h = harness();
    h.add('a');
    const peer = h.peers.get('a') as ReturnType<typeof fakeConnection>;
    const network = h.networks.get('a') as Network;
    network.estimate = 3_000_000;
    await h.advance(30_000);
    network.estimate = 600_000;
    await h.advance(2_000);
    expect(lastVideo(peer)).toEqual(wifiTier('excellent'));
    await h.advance(2_000);
    expect(lastVideo(peer)).toEqual(wifiTier('fair'));
  });

  test('une perte montante de 10 % retire un cran, même sur un lien large (#19775)', async () => {
    const h = harness();
    h.add('a');
    const network = h.networks.get('a') as Network;
    network.estimate = 3_000_000;
    network.uplinkLoss = 12;
    await h.advance(4_000);
    expect(lastVideo(h.peers.get('a') as ReturnType<typeof fakeConnection>)).toEqual(wifiTier('good'));
  });

  test('un lien critique bascule sur le profil dégradé (150 kb/s, 15 i/s, voix 16 kb/s) ; il ne le quitte qu\u2019à un lien « good » (#24467)', async () => {
    const h = harness();
    h.add('a');
    const peer = h.peers.get('a') as ReturnType<typeof fakeConnection>;
    const network = h.networks.get('a') as Network;
    network.loss = 12;
    const [critical] = await h.advance(2_000);
    expect(critical?.profile).toBe('degraded');
    expect(critical?.audioBitrate).toBe(16_000);
    expect(peer.senders.audio.encodings[0]).toMatchObject({ maxBitrate: 16_000 });
    network.loss = 4;
    const [fair] = await h.advance(2_000);
    expect(fair?.total.ladder).toBe('fair');
    expect(fair?.profile).toBe('degraded');
    network.loss = 2;
    const [good] = await h.advance(2_000);
    expect(good?.total.ladder).toBe('good');
    expect(good?.profile).toBe('wifi');
  });

  test('la gigue soutenue plafonne la voix à 24 kb/s au deuxième relevé, et le premier relevé calme la lève (#24467)', async () => {
    const h = harness();
    h.add('a');
    const peer = h.peers.get('a') as ReturnType<typeof fakeConnection>;
    const network = h.networks.get('a') as Network;
    network.jitter = 40;
    const [first] = await h.advance(2_000);
    expect(first?.audioBitrate).toBe(32_000);
    const [second] = await h.advance(2_000);
    expect(second?.audioBitrate).toBe(24_000);
    expect(peer.senders.audio.encodings[0]).toMatchObject({ maxBitrate: 24_000 });
    network.jitter = 30;
    const [calm] = await h.advance(2_000);
    expect(calm?.audioBitrate).toBe(32_000);
  });

  test('un lien reconstruit pour le même pair reçoit ses plafonds au premier relevé (#19775)', async () => {
    const h = harness();
    h.add('a');
    await h.advance(2_000);
    h.add('a');
    await h.advance(2_000);
    const rebuilt = h.peers.get('a') as ReturnType<typeof fakeConnection>;
    expect(rebuilt.senders.video.sets.length).toBe(1);
    expect(lastVideo(rebuilt)).toEqual(wifiTier('excellent'));
  });

  test('pendant un partage d’écran, la vidéo garde sa résolution : 3 Mb/s, 15 i/s, jamais réduite (#19777)', async () => {
    let sharing = true;
    const h = harness({ sharingScreen: () => sharing });
    h.add('a');
    await h.advance(2_000);
    const peer = h.peers.get('a') as ReturnType<typeof fakeConnection>;
    expect(lastVideo(peer)).toEqual(sent({ active: true, maxBitrate: 3_000_000, scaleResolutionDownBy: 1, maxFramerate: 15 }));
    expect(peer.senders.video.preference).toBe('maintain-resolution');
    sharing = false;
    await h.advance(2_000);
    expect(lastVideo(peer)).toEqual(wifiTier('excellent'));
    expect(peer.senders.video.preference).toBe('maintain-framerate');
  });
});
