import { describe, expect, test } from 'bun:test';

import { writeHideIpAddress } from './call-address-privacy';
import { ANSWER_RESEND_DELAYS_MS, OFFER_RESEND_DELAYS_MS, createPeerLink, ICE_DISCONNECT_GRACE_MS, ICE_RESTART_MAX_ATTEMPTS, ICE_RESTART_WATCHDOG_MS, isPolitePeer, isStaleEpoch, orderVideoCodecs, peerConfiguration, restartBackoffMs, RESTART_BOUNDS, type LinkCadence, type LinkState, type OutgoingSignal } from './peer-link';

/**
 * LE LIEN PAIR-À-PAIR (#6382, #8044) — les trois règles d'iOS
 * (`CallManager.swift` § 3.5) sur une `RTCPeerConnection` simulée : la
 * négociation parfaite, l'époque de négociation et la reprise ICE bornée.
 */

type Track = { readonly kind: 'audio' | 'video' };
type Transceiver = { direction: string; readonly sender: { track: Track | null; replaceTrack: (t: Track | null) => Promise<void> }; readonly receiver: { readonly track: Track }; readonly setCodecPreferences?: (codecs: readonly { readonly mimeType: string }[]) => void };

function fakeConnection(options: { readonly codecPreferences?: boolean } = {}) {
  const calls: string[] = [];
  const transceivers: Transceiver[] = [];
  const addTransceiver = (trackOrKind: Track | 'audio' | 'video', init: { direction: string }): Transceiver => {
    const kind = typeof trackOrKind === 'string' ? trackOrKind : trackOrKind.kind;
    const sender = { track: typeof trackOrKind === 'string' ? null : trackOrKind, replaceTrack: async (t: Track | null) => void (sender.track = t) };
    const transceiver: Transceiver = {
      direction: init.direction,
      sender,
      receiver: { track: { kind } },
      ...(options.codecPreferences === false
        ? {}
        : { setCodecPreferences: (codecs: readonly { readonly mimeType: string }[]) => void calls.push(`codecs:${kind}:${codecs.map((codec) => codec.mimeType).join(',')}`) }),
    };
    transceivers.push(transceiver);
    calls.push(`add:${kind}:${init.direction}`);
    return transceiver;
  };
  const pc = {
    signalingState: 'stable',
    connectionState: 'new',
    localDescription: null as { type: string; sdp: string } | null,
    remoteDescription: null as { type: string; sdp: string } | null,
    onicecandidate: null as ((event: { candidate: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null } | null }) => void) | null,
    ontrack: null as ((event: { track: Track }) => void) | null,
    onnegotiationneeded: null as (() => void) | null,
    onconnectionstatechange: null as (() => void) | null,
    onsignalingstatechange: null as (() => void) | null,
    addTransceiver,
    getTransceivers: () => transceivers,
    createOffer: async (options?: { iceRestart?: boolean }) => {
      calls.push(options?.iceRestart === true ? 'createOffer:restart' : 'createOffer');
      return { type: 'offer', sdp: 'restart-offer' };
    },
    setLocalDescription: async (description?: { type: string; sdp: string }) => {
      const next = description ?? (pc.remoteDescription?.type === 'offer' && pc.signalingState === 'have-remote-offer' ? { type: 'answer', sdp: 'answer-sdp' } : { type: 'offer', sdp: 'offer-sdp' });
      pc.localDescription = next;
      pc.signalingState = next.type === 'offer' ? 'have-local-offer' : 'stable';
      calls.push(`setLocal:${next.type}`);
    },
    setRemoteDescription: async (description: { type: string; sdp: string }) => {
      pc.remoteDescription = description;
      pc.signalingState = description.type === 'offer' ? 'have-remote-offer' : 'stable';
      calls.push(`setRemote:${description.type}`);
    },
    addIceCandidate: async (candidate: { candidate?: string }) => void calls.push(`candidate:${candidate.candidate ?? ''}`),
    getConfiguration: () => ({ iceServers: [] }),
    setConfiguration: (config: { iceServers: unknown[]; iceTransportPolicy?: string }) => void calls.push(`config:${config.iceServers.length}${config.iceTransportPolicy === undefined ? '' : `:${config.iceTransportPolicy}`}`),
    close: () => void calls.push('close'),
  };
  const setState = (state: string) => {
    pc.connectionState = state;
    pc.onconnectionstatechange?.();
  };
  return { pc, calls, setState };
}

function link(options: { readonly local?: string; readonly remote?: string; readonly video?: boolean; readonly receiveOnly?: boolean; readonly shapeSdp?: (sdp: string) => string; readonly codecPreferences?: boolean; readonly iceServers?: readonly RTCIceServer[]; readonly transport?: 'all' | 'relay'; readonly onRelayMissing?: () => void; readonly holdAnswer?: boolean; readonly delivery?: (signal: OutgoingSignal) => Promise<'acked' | 'lost'>; readonly random?: () => number; readonly cadence?: LinkCadence } = {}) {
  const configs: RTCConfiguration[] = [];
  const fake = fakeConnection(options.codecPreferences === undefined ? {} : { codecPreferences: options.codecPreferences });
  const sent: OutgoingSignal[] = [];
  const states: LinkState[] = [];
  const timers: Array<{ fn: () => void; ms: number; active: boolean }> = [];
  const tracks: Track[] = [{ kind: 'audio' }, ...(options.video === true ? [{ kind: 'video' as const }] : [])];
  const localStream = { getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'), getVideoTracks: () => tracks.filter((t) => t.kind === 'video') } as unknown as MediaStream;
  const remoteTracks: Track[] = [];
  const remoteStream = { getTracks: () => remoteTracks, addTrack: (t: Track) => void remoteTracks.push(t) } as unknown as MediaStream;
  const peer = createPeerLink({
    localUserId: options.local ?? 'u-a',
    remoteUserId: options.remote ?? 'u-b',
    iceServers: options.iceServers ?? [],
    ...(options.transport === undefined ? {} : { transport: options.transport }),
    ...(options.onRelayMissing === undefined ? {} : { onRelayMissing: options.onRelayMissing }),
    localStream,
    ...(options.receiveOnly === true ? { receiveOnly: true } : {}),
    ...(options.holdAnswer === true ? { holdAnswer: true } : {}),
    ...(options.cadence === undefined ? {} : { cadence: options.cadence }),
    ...(options.shapeSdp === undefined ? {} : { shapeSdp: options.shapeSdp }),
    send: (signal) => {
      sent.push(signal);
      return options.delivery?.(signal);
    },
    onRemoteStream: () => undefined,
    onState: (state) => void states.push(state),
    ...(options.random === undefined ? {} : { random: options.random }),
    createConnection: (config) => {
      configs.push(config);
      return fake.pc as unknown as RTCPeerConnection;
    },
    createStream: () => remoteStream,
    schedule: (fn, ms) => {
      const timer = { fn, ms, active: true };
      timers.push(timer);
      return timer;
    },
    cancel: (handle) => void ((handle as { active: boolean }).active = false),
  });
  const runTimers = () => {
    for (const timer of timers.splice(0)) if (timer.active) timer.fn();
  };
  return { peer, fake, sent, states, timers, runTimers, remoteTracks, configs, tracks };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('règles pures', () => {
  test('le plus petit identifiant est poli ; soi-même et le vide ne le sont jamais', () => {
    expect(isPolitePeer('a', 'b')).toBe(true);
    expect(isPolitePeer('b', 'a')).toBe(false);
    expect(isPolitePeer('a', 'a')).toBe(false);
    expect(isPolitePeer('', 'b')).toBe(false);
  });

  test('une époque plus ancienne que la plus haute vue est périmée', () => {
    expect(isStaleEpoch(1, 2)).toBe(true);
    expect(isStaleEpoch(2, 2)).toBe(false);
    expect(isStaleEpoch(3, 2)).toBe(false);
  });

  test('la reprise ICE : immédiate, puis 2, 4, 4, 4 s — la cadence d’iOS (`CallReliabilityPolicy.reconnectBackoffSeconds`, plafond 4 s)', () => {
    expect([1, 2, 3, 4, 5, 6].map((attempt) => restartBackoffMs(attempt))).toEqual([0, 2_000, 4_000, 4_000, 4_000, 4_000]);
  });

  test('la grâce avant de dire la coupure est celle d’iOS : 3,5 s (`QualityThresholds.disconnectDebounceSeconds`, #24232)', () => {
    expect(ICE_DISCONNECT_GRACE_MS).toBe(3_500);
  });

  test('la gigue reste dans ±15 % de la cadence, et la première reprise est toujours immédiate (#24232)', () => {
    for (const attempt of [2, 3, 4, 5, 8]) {
      const base = restartBackoffMs(attempt);
      expect(restartBackoffMs(attempt, 0)).toBe(Math.round(base * 0.85));
      expect(restartBackoffMs(attempt, 0.999999)).toBeLessThanOrEqual(Math.round(base * 1.15));
      expect(restartBackoffMs(attempt, 0.999999)).toBeGreaterThan(base);
    }
    expect(restartBackoffMs(1, 0)).toBe(0);
  });

  test('le maillage d’un appel de groupe reprend comme iOS et Android : 0, 2, 4, 8, 16, 16 s (#25361)', () => {
    expect([1, 2, 3, 4, 5, 6].map((attempt) => restartBackoffMs(attempt, 0.5, 'mesh'))).toEqual([0, 2_000, 4_000, 8_000, 16_000, 16_000]);
    expect([1, 2, 3, 4, 5, 6].map((attempt) => restartBackoffMs(attempt, 0.5, 'duo'))).toEqual([0, 2_000, 4_000, 4_000, 4_000, 4_000]);
  });

  test('huit reprises avant la dernière chance, comme iOS', () => {
    expect(ICE_RESTART_MAX_ATTEMPTS).toBe(8);
  });
});

describe('reprise ICE d’un lien de groupe (#25361)', () => {
  test('la grâce d’un lien de maillage est de 3 s, celle d’un duo de 3,5 s', () => {
    const mesh = link({ cadence: 'mesh' });
    mesh.fake.setState('connected');
    mesh.fake.setState('disconnected');
    expect(mesh.timers[0]?.ms).toBe(3_000);
    const duo = link();
    duo.fake.setState('connected');
    duo.fake.setState('disconnected');
    expect(duo.timers[0]?.ms).toBe(3_500);
  });

  test('un lien de maillage est « failed » après 5 reprises ratées, un duo en tient 8', () => {
    const reprises = (cadence: LinkCadence | undefined): number => {
      const { fake, states } = link(cadence === undefined ? {} : { cadence });
      fake.setState('connected');
      let n = 0;
      while (states.at(-1) !== 'failed' && n < 20) {
        fake.setState('failed');
        n += 1;
      }
      return n - 1;
    };
    expect(reprises('mesh')).toBe(RESTART_BOUNDS.mesh.maxAttempts);
    expect(reprises(undefined)).toBe(RESTART_BOUNDS.duo.maxAttempts);
  });

  test('un lien de maillage garde la dernière chance par le relais après ses 5 reprises (#19776)', () => {
    const { fake, states } = link({ cadence: 'mesh', iceServers: [{ urls: 'turn:relay.example.test:3478', username: 'u', credential: 'c' }] });
    fake.setState('connected');
    for (let attempt = 0; attempt < RESTART_BOUNDS.mesh.maxAttempts; attempt += 1) fake.setState('failed');
    expect(fake.calls.some((call) => call.endsWith(':relay'))).toBe(false);
    fake.setState('failed');
    expect(fake.calls).toContain('config:0:relay');
    expect(states.at(-1)).toBe('reconnecting');
    fake.setState('failed');
    expect(states.at(-1)).toBe('failed');
  });

  test('les reprises d’un lien de maillage attendent 0, 2, 4, 8, 16 s', () => {
    const { fake, timers } = link({ cadence: 'mesh', random: () => 0.5 });
    fake.setState('connected');
    const delays: number[] = [];
    for (let n = 0; n < 5; n += 1) {
      fake.setState('failed');
      delays.push(timers.filter((timer) => timer.active).at(-1)?.ms ?? -1);
    }
    expect(delays).toEqual([0, 2_000, 4_000, 8_000, 16_000]);
  });
});

describe('offre et réponse', () => {
  test('l’offrant pose une ligne audio sendrecv et une ligne vidéo recvonly sans caméra', async () => {
    const { peer, fake, sent, states } = link();
    await peer.offer();
    expect(fake.calls.slice(0, 2)).toEqual(['add:audio:sendrecv', 'add:video:recvonly']);
    expect(sent).toEqual([{ type: 'offer', sdp: 'offer-sdp', negotiationId: 1 }]);
    expect(states).toEqual(['connecting']);
  });

  test('la description envoyée passe par le réglage Opus, offre comme réponse ; la locale reste celle du navigateur (#8697)', async () => {
    const offerer = link({ shapeSdp: (sdp) => `${sdp}+opus` });
    await offerer.peer.offer();
    expect(offerer.sent).toEqual([{ type: 'offer', sdp: 'offer-sdp+opus', negotiationId: 1 }]);
    expect(offerer.fake.pc.localDescription?.sdp).toBe('offer-sdp');
    const answerer = link({ local: 'u-b', remote: 'u-a', shapeSdp: (sdp) => `${sdp}+opus` });
    await answerer.peer.receiveDescription({ type: 'offer', sdp: 'remote-offer' }, 2);
    expect(answerer.sent).toEqual([{ type: 'answer', sdp: 'answer-sdp+opus', negotiationId: 2 }]);
  });

  test('avec la caméra, la ligne vidéo émet', async () => {
    const { peer, fake } = link({ video: true });
    await peer.offer();
    expect(fake.calls).toContain('add:video:sendrecv');
  });

  test('le répondant accroche ses pistes aux lignes de l’offre et répond à la MÊME époque', async () => {
    const { peer, fake, sent } = link({ local: 'u-b', remote: 'u-a' });
    fake.pc.addTransceiver('audio', { direction: 'recvonly' });
    fake.calls.length = 0;
    await peer.receiveDescription({ type: 'offer', sdp: 'remote-offer' }, 4);
    expect(fake.calls).toEqual(['setRemote:offer', 'setLocal:answer']);
    expect(fake.pc.getTransceivers()[0]?.direction).toBe('sendrecv');
    expect(sent).toEqual([{ type: 'answer', sdp: 'answer-sdp', negotiationId: 4 }]);
  });

  test('en réception seule (aperçu avant décroché, #8480), le répondant n’accroche AUCUNE piste et ne peut pas en ajouter', async () => {
    const { peer, fake, sent } = link({ local: 'u-b', remote: 'u-a', video: true, receiveOnly: true });
    fake.pc.addTransceiver('audio', { direction: 'sendrecv' });
    fake.pc.addTransceiver('video', { direction: 'sendrecv' });
    await peer.receiveDescription({ type: 'offer', sdp: 'remote-offer' }, 1);
    await peer.setVideoTrack({ kind: 'video' } as unknown as MediaStreamTrack);
    await peer.setAudioTrack({ kind: 'audio' } as unknown as MediaStreamTrack);
    expect(fake.pc.getTransceivers().map((t) => [t.direction, t.sender.track])).toEqual([['recvonly', null], ['recvonly', null]]);
    expect(sent.map((signal) => signal.type)).toEqual(['answer']);
  });

  test('un candidat arrivé avant la description attend, puis passe', async () => {
    const { peer, fake } = link();
    await peer.receiveCandidate({ candidate: 'c1' }, 0);
    expect(fake.calls).not.toContain('candidate:c1');
    await peer.receiveDescription({ type: 'offer', sdp: 'x' }, 1);
    expect(fake.calls).toContain('candidate:c1');
  });

  test('le 201e candidat tamponné fait sortir le plus ancien', async () => {
    const { peer, fake } = link();
    for (let i = 0; i < 201; i += 1) await peer.receiveCandidate({ candidate: `c${i}` }, 0);
    await peer.receiveDescription({ type: 'offer', sdp: 'x' }, 1);
    expect(fake.calls).not.toContain('candidate:c0');
    expect(fake.calls).toContain('candidate:c1');
    expect(fake.calls).toContain('candidate:c200');
  });

  test('un signal d’une époque périmée est écarté', async () => {
    const { peer, fake } = link();
    await peer.offer();
    await peer.offer().catch(() => undefined);
    fake.calls.length = 0;
    await peer.receiveDescription({ type: 'answer', sdp: 'old' }, 0);
    expect(fake.calls).toEqual([]);
  });

  test('les candidats locaux partent avec l’époque courante', async () => {
    const { peer, fake, sent } = link();
    await peer.offer();
    fake.pc.onicecandidate?.({ candidate: { candidate: 'cand', sdpMid: '0', sdpMLineIndex: 0 } });
    fake.pc.onicecandidate?.({ candidate: null });
    expect(sent.at(-1)).toEqual({ type: 'ice-candidate', candidate: 'cand', sdpMid: '0', sdpMLineIndex: 0, negotiationId: 1 });
    expect(sent).toHaveLength(2);
  });

  test('les pistes distantes rejoignent UN flux', () => {
    const { fake, remoteTracks } = link();
    fake.pc.ontrack?.({ track: { kind: 'audio' } });
    fake.pc.ontrack?.({ track: { kind: 'video' } });
    expect(remoteTracks.map((t) => t.kind)).toEqual(['audio', 'video']);
  });
});

describe('négociation parfaite', () => {
  test('collision : le pair IMPOLI ignore l’offre entrante', async () => {
    const { peer, fake, sent } = link({ local: 'u-b', remote: 'u-a' });
    await peer.offer();
    fake.calls.length = 0;
    await peer.receiveDescription({ type: 'offer', sdp: 'theirs' }, 1);
    expect(fake.calls).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  test('collision : le pair POLI cède et répond', async () => {
    const { peer, fake, sent } = link({ local: 'u-a', remote: 'u-b' });
    await peer.offer();
    await peer.receiveDescription({ type: 'offer', sdp: 'theirs' }, 1);
    expect(fake.calls).toContain('setRemote:offer');
    expect(sent.at(-1)?.type).toBe('answer');
  });

  test('la renégociation automatique n’est ouverte qu’après la première connexion', async () => {
    const { fake, sent } = link();
    fake.pc.onnegotiationneeded?.();
    await flush();
    expect(sent).toHaveLength(0);
    fake.setState('connected');
    fake.pc.onnegotiationneeded?.();
    await flush();
    expect(sent.at(-1)?.type).toBe('offer');
  });
});

describe('reprise ICE', () => {
  test('déconnecté : la grâce passe SANS rien dire, puis « reconnexion » et une offre de redémarrage ICE (#24232)', async () => {
    const { fake, states, timers, runTimers } = link();
    fake.setState('connected');
    fake.setState('disconnected');
    expect(states).toEqual(['connected']);
    expect(timers[0]?.ms).toBe(ICE_DISCONNECT_GRACE_MS);
    runTimers();
    expect(states.at(-1)).toBe('reconnecting');
    runTimers();
    await flush();
    expect(fake.calls).toContain('createOffer:restart');
  });

  test('revenu pendant la grâce : aucune reprise, et « Reconnexion… » n’a jamais été dit (#24232)', () => {
    const { fake, states, runTimers } = link();
    fake.setState('connected');
    fake.setState('disconnected');
    fake.setState('connected');
    runTimers();
    expect(fake.calls).not.toContain('createOffer:restart');
    expect(states).not.toContain('reconnecting');
    expect(states.at(-1)).toBe('connected');
  });

  test('avant la première connexion, un lien qui décroche se dit toujours « connexion »', () => {
    const { fake, states } = link();
    fake.setState('disconnected');
    expect(states).toEqual(['connecting']);
  });

  test(`après ${ICE_RESTART_MAX_ATTEMPTS} reprises ratées, le lien est « failed »`, () => {
    const { fake, states } = link();
    fake.setState('connected');
    for (let attempt = 0; attempt <= ICE_RESTART_MAX_ATTEMPTS; attempt += 1) fake.setState('failed');
    expect(states.at(-1)).toBe('failed');
  });

  test('les reprises successives attendent 0, 2, 4, 4, 4 s (#24232)', () => {
    const { fake, timers } = link({ random: () => 0.5 });
    fake.setState('connected');
    const delays: number[] = [];
    for (let n = 0; n < 5; n += 1) {
      fake.setState('failed');
      delays.push(timers.filter((timer) => timer.active).at(-1)?.ms ?? -1);
    }
    expect(delays).toEqual([0, 2_000, 4_000, 4_000, 4_000]);
  });

  test('une coupure de 30 s : le lien ne renonce pas, une offre de reprise part au moins toutes les 9,6 s, et le retour reprend sans geste (#24232)', async () => {
    const { fake, states, timers } = link({ random: () => 0.999999 });
    fake.setState('connected');
    fake.setState('disconnected');
    const offers: number[] = [];
    let elapsed = 0;
    while (elapsed < 30_000) {
      const next = timers.find((timer) => timer.active);
      if (next === undefined) break;
      next.active = false;
      elapsed += next.ms;
      const before = fake.calls.filter((call) => call === 'createOffer:restart').length;
      next.fn();
      await flush();
      if (fake.calls.filter((call) => call === 'createOffer:restart').length > before) offers.push(elapsed);
    }
    expect(elapsed).toBeGreaterThanOrEqual(30_000);
    expect(states).not.toContain('failed');
    const gaps = offers.slice(1).map((at, index) => at - (offers[index] ?? 0));
    expect(Math.max(...gaps)).toBeLessThanOrEqual(4_600 + ICE_RESTART_WATCHDOG_MS);
    fake.setState('connected');
    expect(states.at(-1)).toBe('connected');
  });

  test('une offre de reprise restée sans réponse est RENVOYÉE, sans attendre un nouvel état (#19776)', async () => {
    const { fake, timers, runTimers } = link();
    fake.setState('connected');
    fake.setState('failed');
    runTimers();
    await flush();
    expect(fake.calls.filter((call) => call === 'createOffer:restart')).toHaveLength(1);
    expect(timers.some((timer) => timer.active && timer.ms === ICE_RESTART_WATCHDOG_MS)).toBe(true);
    runTimers();
    runTimers();
    await flush();
    expect(fake.calls.filter((call) => call === 'createOffer:restart')).toHaveLength(2);
  });

  test('l’offre bloquée en have-local-offer est annulée AVANT d’être refaite (#19776)', async () => {
    const { fake, sent, runTimers } = link();
    fake.setState('connected');
    fake.setState('failed');
    runTimers();
    await flush();
    expect(fake.pc.signalingState).toBe('have-local-offer');
    fake.calls.length = 0;
    runTimers();
    runTimers();
    await flush();
    expect(fake.calls.slice(0, 3)).toEqual(['setLocal:rollback', 'createOffer:restart', 'setLocal:offer']);
    expect(sent.filter((signal) => signal.type === 'offer').map((signal) => signal.negotiationId)).toEqual([1, 2]);
  });

  test('une reprise répondue et reconnectée arrête la veille : aucune offre de plus', async () => {
    const { fake, runTimers } = link();
    fake.setState('connected');
    fake.setState('failed');
    runTimers();
    await flush();
    fake.pc.signalingState = 'stable';
    fake.setState('connected');
    runTimers();
    runTimers();
    await flush();
    expect(fake.calls.filter((call) => call === 'createOffer:restart')).toHaveLength(1);
  });

  test('restartIce relance tout de suite un lien connecté, sans le dire « reconnexion » (#19776)', async () => {
    const { peer, fake, states, timers } = link();
    fake.setState('connected');
    peer.restartIce();
    await flush();
    expect(fake.calls).toContain('createOffer:restart');
    expect(states).toEqual(['connected']);
    expect(timers.some((timer) => timer.active && timer.ms === ICE_RESTART_WATCHDOG_MS)).toBe(true);
  });

  test('restartIce n’interrompt pas une première négociation', async () => {
    const { peer, fake } = link();
    await peer.offer();
    peer.restartIce();
    await flush();
    expect(fake.calls).not.toContain('createOffer:restart');
  });

  test('restartIce { firstNegotiation } relance une connexion qui ne s\'établit pas, une seule fois, sans la dire « reconnexion » (#24459)', async () => {
    const { peer, fake, states, timers } = link();
    await peer.offer();
    peer.restartIce({ firstNegotiation: true });
    await flush();
    expect(fake.calls.filter((call) => call === 'createOffer:restart')).toHaveLength(1);
    expect(states).not.toContain('reconnecting');
    expect(timers.some((timer) => timer.active && timer.ms === ICE_RESTART_WATCHDOG_MS)).toBe(true);
  });

  test('si la veille trouve le lien connecté mais l’offre sans réponse, elle l’annule sans rien renvoyer', async () => {
    const { peer, fake, states, runTimers } = link();
    fake.setState('connected');
    peer.restartIce();
    await flush();
    fake.calls.length = 0;
    runTimers();
    await flush();
    expect(fake.calls).toEqual(['setLocal:rollback']);
    expect(states).toEqual(['connected']);
  });

  test(`après ${ICE_RESTART_MAX_ATTEMPTS} reprises ratées, un relais TURN est imposé pour UNE dernière reprise, puis « failed » (#19776)`, async () => {
    const { fake, states, runTimers } = link({ iceServers: [{ urls: 'stun:stun.example.test' }, { urls: 'turn:relay.example.test:3478', username: 'u', credential: 'c' }] });
    fake.setState('connected');
    for (let attempt = 0; attempt < ICE_RESTART_MAX_ATTEMPTS; attempt += 1) fake.setState('failed');
    expect(fake.calls.some((call) => call.endsWith(':relay'))).toBe(false);
    fake.setState('failed');
    expect(fake.calls).toContain('config:0:relay');
    expect(states.at(-1)).toBe('reconnecting');
    runTimers();
    await flush();
    expect(fake.calls.at(-1)).toBe('setLocal:offer');
    fake.setState('failed');
    expect(states.at(-1)).toBe('failed');
  });

  test('sans relais TURN connu, aucune bascule : « failed » après les reprises', () => {
    const { fake } = link({ iceServers: [{ urls: 'stun:stun.example.test' }] });
    fake.setState('connected');
    for (let attempt = 0; attempt <= ICE_RESTART_MAX_ATTEMPTS; attempt += 1) fake.setState('failed');
    expect(fake.calls.some((call) => call.startsWith('config:'))).toBe(false);
  });

  test('fermer arrête aussi la veille des reprises', async () => {
    const { peer, fake, timers } = link();
    fake.setState('connected');
    peer.restartIce();
    await flush();
    peer.close();
    expect(timers.filter((timer) => timer.active)).toHaveLength(0);
  });

  test('fermer coupe les écouteurs et la connexion', () => {
    const { peer, fake } = link();
    peer.close();
    expect(fake.calls).toContain('close');
    expect(fake.pc.onconnectionstatechange).toBeNull();
  });
});

describe('le canal de données des sous-titres (#8048)', () => {
  const channelLink = (channelLabel?: string) => {
    const fake = fakeConnection();
    const created: Array<{ readonly label: string; readonly ordered: boolean | undefined; readonly beforeOffer: boolean }> = [];
    const handed: string[] = [];
    const pc = Object.assign(fake.pc, {
      ondatachannel: null as ((event: { channel: { label: string } }) => void) | null,
      createDataChannel: (label: string, init?: { ordered?: boolean }) => {
        created.push({ label, ordered: init?.ordered, beforeOffer: !fake.calls.includes('setLocal:offer') });
        return { label };
      },
    });
    const localStream = { getAudioTracks: () => [{ kind: 'audio' }], getVideoTracks: () => [] } as unknown as MediaStream;
    const peer = createPeerLink({
      localUserId: 'u-a',
      remoteUserId: 'u-b',
      iceServers: [],
      localStream,
      send: () => undefined,
      onRemoteStream: () => undefined,
      onState: () => undefined,
      onChannel: (channel) => void handed.push(channel.label),
      ...(channelLabel === undefined ? {} : { channelLabel }),
      createConnection: () => pc as unknown as RTCPeerConnection,
      createStream: () => ({ getTracks: () => [], addTrack: () => undefined }) as unknown as MediaStream,
    });
    return { peer, pc, created, handed };
  };

  test('l’offrant crée le canal « transcription » AVANT l’offre (m=application), ordonné, et le remet', async () => {
    const h = channelLink();
    await h.peer.offer();
    expect(h.created).toEqual([{ label: 'transcription', ordered: true, beforeOffer: true }]);
    expect(h.handed).toEqual(['transcription']);
  });

  test('celui qui répond reçoit le canal du pair ; un autre libellé est ignoré ; fermer le débranche', () => {
    const h = channelLink();
    h.pc.ondatachannel?.({ channel: { label: 'autre' } });
    h.pc.ondatachannel?.({ channel: { label: 'transcription' } });
    expect(h.handed).toEqual(['transcription']);
    expect(h.created).toEqual([]);
    h.peer.close();
    expect(h.pc.ondatachannel).toBeNull();
  });

  test('le lien d’aperçu ouvre et n’adopte QUE son canal de contrôle, sous son propre libellé (#8796)', async () => {
    const offering = channelLink('meeshy-preview-control');
    await offering.peer.offer();
    expect(offering.created).toEqual([{ label: 'meeshy-preview-control', ordered: true, beforeOffer: true }]);
    const answering = channelLink('meeshy-preview-control');
    answering.pc.ondatachannel?.({ channel: { label: 'transcription' } });
    answering.pc.ondatachannel?.({ channel: { label: 'meeshy-preview-control' } });
    expect(answering.handed).toEqual(['meeshy-preview-control']);
  });
});

describe('configuration et codecs de la négociation (#11319)', () => {
  const CAPABILITIES: Readonly<Record<string, readonly { readonly mimeType: string; readonly clockRate: number }[]>> = {
    audio: [{ mimeType: 'audio/red', clockRate: 48000 }, { mimeType: 'audio/opus', clockRate: 48000 }, { mimeType: 'audio/G722', clockRate: 8000 }],
    video: [
      { mimeType: 'video/VP9', clockRate: 90000 },
      { mimeType: 'video/rtx', clockRate: 90000 },
      { mimeType: 'video/AV1', clockRate: 90000 },
      { mimeType: 'video/VP8', clockRate: 90000 },
      { mimeType: 'video/H264', clockRate: 90000 },
      { mimeType: 'video/ulpfec', clockRate: 90000 },
    ],
  };

  const withCodecCapabilities = async <T>(run: () => Promise<T>): Promise<T> => {
    const globals = globalThis as unknown as { RTCRtpReceiver?: unknown };
    const previous = globals.RTCRtpReceiver;
    globals.RTCRtpReceiver = { getCapabilities: (kind: string) => ({ codecs: CAPABILITIES[kind] ?? [], headerExtensions: [] }) };
    try {
      return await run();
    } finally {
      globals.RTCRtpReceiver = previous;
    }
  };

  test('la connexion est en max-bundle, rtcp-mux exigé, pool ICE de 4, et garde les serveurs ICE', () => {
    const servers = [{ urls: 'turn:relay.example.test:3478', username: 'u', credential: 'c' }];
    expect(peerConfiguration(servers)).toEqual({ iceServers: servers, bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require', iceCandidatePoolSize: 4 });
  });

  test('createPeerLink crée sa connexion avec cette configuration', () => {
    const seen: RTCConfiguration[] = [];
    const fake = fakeConnection();
    createPeerLink({
      localUserId: 'u-a',
      remoteUserId: 'u-b',
      iceServers: [],
      localStream: { getAudioTracks: () => [], getVideoTracks: () => [] } as unknown as MediaStream,
      send: () => undefined,
      onRemoteStream: () => undefined,
      onState: () => undefined,
      createConnection: (config) => {
        seen.push(config);
        return fake.pc as unknown as RTCPeerConnection;
      },
      createStream: () => ({ getTracks: () => [], addTrack: () => undefined }) as unknown as MediaStream,
    });
    expect(seen).toEqual([{ iceServers: [], bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require', iceCandidatePoolSize: 4 }]);
  });

  test('l’ordre vidéo garde H264 puis VP8 puis VP9, suivis du RTX, et exclut AV1, ULPFEC et RED', () => {
    expect(orderVideoCodecs(CAPABILITIES.video ?? []).map((codec) => codec.mimeType)).toEqual(['video/H264', 'video/VP8', 'video/VP9', 'video/rtx']);
  });

  const H264 = (profileLevelId: string, packetizationMode = 1) => ({ mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: `level-asymmetry-allowed=1;packetization-mode=${packetizationMode};profile-level-id=${profileLevelId}` });
  const BROWSER_H264 = [H264('42001f'), H264('42e01f'), H264('4d001f'), H264('f4001f'), H264('640c1f'), H264('64001f')];
  const fmtps = (codecs: readonly RTCRtpCodec[]) => codecs.map((codec) => (codec.mimeType === 'video/H264' ? /profile-level-id=([0-9a-f]+)/i.exec(codec.sdpFmtpLine ?? '')?.[1] : codec.mimeType));

  test('dans H264, High puis Main passent AVANT la baseline contrainte ; un profil inconnu ferme la marche (#19777)', () => {
    expect(fmtps(orderVideoCodecs(BROWSER_H264))).toEqual(['640c1f', '64001f', '4d001f', '42001f', '42e01f', 'f4001f']);
  });

  test('un codec encodé en matériel passe devant, H264 restant en tête (#19777)', () => {
    const codecs = [...BROWSER_H264, { mimeType: 'video/VP8', clockRate: 90000 }, { mimeType: 'video/VP9', clockRate: 90000 }, { mimeType: 'video/rtx', clockRate: 90000 }, { mimeType: 'video/AV1', clockRate: 90000 }];
    expect(fmtps(orderVideoCodecs(codecs, new Set(['vp9', 'h264-baseline'] as const)))).toEqual(['42001f', '42e01f', '640c1f', '64001f', '4d001f', 'f4001f', 'video/VP9', 'video/VP8', 'video/rtx']);
  });

  test('sans H264 offert, le codec encodé en matériel prend la tête ; une sonde vide garde l’ordre statique', () => {
    const codecs = [{ mimeType: 'video/VP8', clockRate: 90000 }, { mimeType: 'video/VP9', clockRate: 90000 }];
    expect(fmtps(orderVideoCodecs(codecs, new Set(['vp9'] as const)))).toEqual(['video/VP9', 'video/VP8']);
    expect(fmtps(orderVideoCodecs(codecs, new Set()))).toEqual(['video/VP8', 'video/VP9']);
  });

  test('sans capacité vidéo annoncée, l’ordre vidéo est vide', () => {
    expect(orderVideoCodecs([])).toEqual([]);
  });

  test('l’offre applique H264 > VP8 > VP9 au transceiver vidéo, et l’audio garde Opus puis RED', async () => {
    const { peer, fake } = link({ video: true });
    await withCodecCapabilities(() => peer.offer());
    expect(fake.calls).toContain('codecs:video:video/H264,video/VP8,video/VP9,video/rtx');
    expect(fake.calls).toContain('codecs:audio:audio/opus,audio/red,audio/G722');
  });

  test('l’offre suit le résultat de la sonde déjà rendu, sans l’attendre (#19777)', async () => {
    const fake = fakeConnection();
    const peer = createPeerLink({
      localUserId: 'u-a',
      remoteUserId: 'u-b',
      iceServers: [],
      localStream: { getAudioTracks: () => [{ kind: 'audio' }], getVideoTracks: () => [{ kind: 'video' }] } as unknown as MediaStream,
      send: () => undefined,
      onRemoteStream: () => undefined,
      onState: () => undefined,
      videoCodecEfficiency: () => new Set(['vp9'] as const),
      createConnection: () => fake.pc as unknown as RTCPeerConnection,
      createStream: () => ({ getTracks: () => [], addTrack: () => undefined }) as unknown as MediaStream,
    });
    await withCodecCapabilities(() => peer.offer());
    expect(fake.calls).toContain('codecs:video:video/H264,video/VP9,video/VP8,video/rtx');
  });

  test('un navigateur qui n’annonce aucune capacité garde la négociation par défaut', async () => {
    const { peer, fake } = link({ video: true });
    await peer.offer();
    expect(fake.calls).toContain('setLocal:offer');
    expect(fake.calls.some((call) => call.startsWith('codecs:'))).toBe(false);
  });

  test('un navigateur sans setCodecPreferences (Firefox avant 128) offre quand même, sans erreur', async () => {
    const { peer, fake, sent } = link({ video: true, codecPreferences: false });
    await withCodecCapabilities(() => peer.offer());
    expect(fake.calls).toContain('setLocal:offer');
    expect(sent.map((signal) => signal.type)).toEqual(['offer']);
  });

  test('le côté qui répond applique H264 > VP8 > VP9 aux lignes vidéo de l’offre reçue', async () => {
    const { peer, fake } = link({ video: true, local: 'u-b', remote: 'u-a' });
    fake.pc.addTransceiver('audio', { direction: 'recvonly' });
    fake.pc.addTransceiver('video', { direction: 'recvonly' });
    await withCodecCapabilities(() => peer.receiveDescription({ type: 'offer', sdp: 'remote-offer' }, 1));
    expect(fake.calls).toContain('codecs:video:video/H264,video/VP8,video/VP9,video/rtx');
    expect(fake.calls.indexOf('codecs:video:video/H264,video/VP8,video/VP9,video/rtx')).toBeLessThan(fake.calls.indexOf('setLocal:answer'));
  });

  test('une caméra allumée après une offre sans vidéo garde H264 d’abord sur sa nouvelle ligne', async () => {
    const { peer, fake } = link({ local: 'u-b', remote: 'u-a' });
    fake.pc.addTransceiver('audio', { direction: 'recvonly' });
    await peer.receiveDescription({ type: 'offer', sdp: 'audio-only-offer' }, 1);
    await withCodecCapabilities(() => peer.setVideoTrack({ kind: 'video' } as unknown as MediaStreamTrack));
    expect(fake.calls).toContain('add:video:sendrecv');
    expect(fake.calls).toContain('codecs:video:video/H264,video/VP8,video/VP9,video/rtx');
  });
});

describe('masquer son adresse IP : le relais TURN devient obligatoire (#11507)', () => {
  const TURN: readonly RTCIceServer[] = [{ urls: 'stun:stun.example.test' }, { urls: 'turn:relay.example.test:3478', username: 'u', credential: 'c' }];
  const STUN_ONLY: readonly RTCIceServer[] = [{ urls: 'stun:stun.example.test' }];

  test('par défaut, aucune politique de transport n\'est posée (toutes les routes)', () => {
    expect('iceTransportPolicy' in peerConfiguration(TURN)).toBe(false);
    expect('iceTransportPolicy' in peerConfiguration(TURN, 'all')).toBe(false);
  });

  test('masqué, peerConfiguration pose iceTransportPolicy relay, le reste inchangé', () => {
    expect(peerConfiguration(TURN, 'relay')).toEqual({ iceServers: [...TURN], bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require', iceCandidatePoolSize: 4, iceTransportPolicy: 'relay' });
  });

  test('le lien masqué crée sa connexion en relay dès l\'origine', () => {
    const { configs } = link({ transport: 'relay', iceServers: TURN });
    expect(configs[0]?.iceTransportPolicy).toBe('relay');
  });

  test('sans transport explicite, le lien suit le réglage de l\'appareil, relu à chaque création (appel et aperçu)', () => {
    writeHideIpAddress(true);
    try {
      expect(link({ iceServers: TURN }).configs[0]?.iceTransportPolicy).toBe('relay');
    } finally {
      writeHideIpAddress(false);
    }
    expect(link({ iceServers: TURN }).configs[0]?.iceTransportPolicy).toBeUndefined();
  });

  test('un lien non masqué ne force rien avant la dernière chance', () => {
    const { configs } = link({ iceServers: TURN });
    expect(configs[0]?.iceTransportPolicy).toBeUndefined();
  });

  test('sans URL TURN, un lien masqué n\'offre pas : l\'échec est dit, aucune négociation ne part', async () => {
    let missing = 0;
    const { peer, fake, sent, states } = link({ transport: 'relay', iceServers: STUN_ONLY, onRelayMissing: () => void (missing += 1) });
    await peer.offer();
    expect(missing).toBe(1);
    expect(sent).toEqual([]);
    expect(fake.calls.some((call) => call.startsWith('add:') || call.startsWith('setLocal:'))).toBe(false);
    expect(states).toEqual([]);
  });

  test('sans URL TURN, un lien masqué qui REÇOIT une offre refuse aussi de répondre', async () => {
    let missing = 0;
    const { peer, fake, sent } = link({ transport: 'relay', iceServers: [], onRelayMissing: () => void (missing += 1) });
    await peer.receiveDescription({ type: 'offer', sdp: 'remote-offer' }, 1);
    expect(missing).toBe(1);
    expect(sent).toEqual([]);
    expect(fake.calls).not.toContain('setRemote:offer');
  });

  test('sans rappel d\'échec fourni (aperçu), le lien masqué sans TURN passe en failed, jamais en clair', async () => {
    const { peer, sent, states } = link({ transport: 'relay', iceServers: STUN_ONLY });
    await peer.offer();
    expect(states).toEqual(['failed']);
    expect(sent).toEqual([]);
  });

  test('avec un TURN, le lien masqué négocie normalement', async () => {
    const { peer, sent } = link({ transport: 'relay', iceServers: TURN });
    await peer.offer();
    expect(sent.map((signal) => signal.type)).toEqual(['offer']);
  });

  test('un rafraîchissement ICE livre le TURN : le lien masqué en attente peut négocier', async () => {
    let missing = 0;
    const { peer, sent } = link({ transport: 'relay', iceServers: STUN_ONLY, onRelayMissing: () => void (missing += 1) });
    peer.setIceServers(TURN);
    await peer.offer();
    expect(missing).toBe(0);
    expect(sent.map((signal) => signal.type)).toEqual(['offer']);
  });

  test('un lien masqué déjà fermé ne rappelle plus l\'échec : l\'appel est fini, on ne le refinit pas', async () => {
    let missing = 0;
    const { peer, sent } = link({ transport: 'relay', iceServers: STUN_ONLY, onRelayMissing: () => void (missing += 1) });
    peer.close();
    await peer.offer();
    expect(missing).toBe(0);
    expect(sent).toEqual([]);
  });

  test('un rafraîchissement ICE ne rend jamais les routes directes à un lien masqué, quelle que soit la configuration relue', () => {
    const { peer, fake } = link({ transport: 'relay', iceServers: TURN });
    peer.setIceServers(TURN);
    expect(fake.calls).toContain('config:2:relay');
    expect(fake.calls).not.toContain('config:2');
  });

  test('un lien non masqué rafraîchi ne s\'impose pas le relais', () => {
    const { peer, fake } = link({ iceServers: TURN });
    peer.setIceServers(TURN);
    expect(fake.calls).toContain('config:2');
  });

  test('non masqué, sans TURN, rien ne change : on négocie', async () => {
    const { peer, sent } = link({ iceServers: STUN_ONLY });
    await peer.offer();
    expect(sent.map((signal) => signal.type)).toEqual(['offer']);
  });
});

describe('lien retenu pendant la sonnerie (#24457)', () => {
  test('l’offre est appliquée et gardée : ni réponse, ni état, ni candidat local avant answer()', async () => {
    const { peer, fake, sent, states } = link({ holdAnswer: true, video: false });
    await peer.receiveDescription({ type: 'offer', sdp: 'remote-offer' }, 1);
    expect(fake.calls).toContain('setRemote:offer');
    expect(fake.calls).not.toContain('setLocal:answer');
    expect(sent).toEqual([]);
    expect(states).toEqual([]);
    expect(fake.pc.signalingState).toBe('have-remote-offer');
  });

  test('masqué sans relais, l\u2019offre reçue pendant la sonnerie ne dit rien : aucun échec, aucune négociation', async () => {
    let missing = 0;
    const { peer, fake, sent, states } = link({ holdAnswer: true, transport: 'relay', iceServers: [{ urls: 'stun:stun.example.test' }], onRelayMissing: () => void (missing += 1) });
    await peer.receiveDescription({ type: 'offer', sdp: 'remote-offer' }, 1);
    expect(missing).toBe(0);
    expect(sent).toEqual([]);
    expect(states).toEqual([]);
    expect(fake.calls).not.toContain('setRemote:offer');
    expect(fake.calls.some((call) => call.startsWith('setLocal:'))).toBe(false);
  });

  test('masqué sans relais, le décroché dit l\u2019échec une fois, sans réponse ni candidat', async () => {
    let missing = 0;
    const { peer, fake, sent, states } = link({ holdAnswer: true, transport: 'relay', iceServers: [{ urls: 'stun:stun.example.test' }], onRelayMissing: () => void (missing += 1) });
    await peer.receiveDescription({ type: 'offer', sdp: 'remote-offer' }, 1);
    await peer.answer();
    await peer.answer();
    expect(missing).toBe(1);
    expect(sent).toEqual([]);
    expect(states).toEqual([]);
    expect(fake.calls.some((call) => call.startsWith('setLocal:'))).toBe(false);
  });

  test('un candidat reçu pendant la retenue est appliqué, pas perdu', async () => {
    const { peer, fake } = link({ holdAnswer: true });
    await peer.receiveDescription({ type: 'offer', sdp: 'remote-offer' }, 1);
    await peer.receiveCandidate({ candidate: 'c1' }, 1);
    expect(fake.calls).toContain('candidate:c1');
  });

  test('answer() attache les pistes acquises depuis, passe en « connecting » et envoie la réponse', async () => {
    const { peer, fake, sent, states, tracks } = link({ holdAnswer: true, video: true });
    tracks.length = 0;
    fake.pc.addTransceiver('audio', { direction: 'recvonly' });
    fake.pc.addTransceiver('video', { direction: 'recvonly' });
    await peer.receiveDescription({ type: 'offer', sdp: 'remote-offer' }, 1);
    const [audioLine, videoLine] = fake.pc.getTransceivers();
    expect(audioLine?.sender.track).toBeNull();
    tracks.push({ kind: 'audio' }, { kind: 'video' });
    await peer.answer();
    expect(audioLine?.sender.track).toEqual({ kind: 'audio' });
    expect(videoLine?.sender.track).toEqual({ kind: 'video' });
    expect(videoLine?.direction).toBe('sendrecv');
    expect(states).toEqual(['connecting']);
    expect(sent).toEqual([{ type: 'answer', sdp: 'answer-sdp', negotiationId: 1 }]);
  });

  test('une seconde offre pendant la retenue REMPLACE la première au lieu d’être ignorée', async () => {
    const { peer, fake, sent } = link({ holdAnswer: true, local: 'u-z', remote: 'u-a' });
    await peer.receiveDescription({ type: 'offer', sdp: 'one' }, 1);
    await peer.receiveDescription({ type: 'offer', sdp: 'two' }, 2);
    expect(fake.calls.filter((call) => call === 'setRemote:offer')).toHaveLength(2);
    await peer.answer();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'answer', negotiationId: 2 });
  });

  test('answer() sans offre levée la retenue sans rien envoyer ; l’offre suivante reçoit sa réponse', async () => {
    const { peer, sent } = link({ holdAnswer: true });
    await peer.answer();
    expect(sent).toEqual([]);
    await peer.receiveDescription({ type: 'offer', sdp: 'late' }, 1);
    expect(sent).toHaveLength(1);
  });

  test('answer() est sans effet une seconde fois', async () => {
    const { peer, sent } = link({ holdAnswer: true });
    await peer.receiveDescription({ type: 'offer', sdp: 'o' }, 1);
    await peer.answer();
    await peer.answer();
    expect(sent).toHaveLength(1);
  });
});

describe('descriptions acquittées (#24461)', () => {
  const remoteOffer = { type: 'offer' as const, sdp: 'remote-offer' };

  test('offre acquittée : aucun renvoi', async () => {
    const { peer, sent, timers } = link({ delivery: async () => 'acked' });
    await peer.offer();
    await flush();
    expect(timers.filter((timer) => timer.active)).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  test('offre perdue : trois envois en tout (iOS signalOfferMaxAttempts), espacés de 0,5 puis 1 s, puis rien', async () => {
    const { peer, sent, timers, runTimers } = link({ delivery: async () => 'lost' });
    await peer.offer();
    const cadence: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      await flush();
      cadence.push(...timers.filter((timer) => timer.active).map((timer) => timer.ms));
      runTimers();
    }
    await flush();
    expect(cadence).toEqual([500, 1_000]);
    expect(OFFER_RESEND_DELAYS_MS).toEqual([500, 1_000]);
    expect(sent.map((signal) => signal.type)).toEqual(['offer', 'offer', 'offer']);
    expect(new Set(sent.map((signal) => signal.negotiationId)).size).toBe(1);
  });

  test('réponse perdue : quatre envois en tout (iOS signalAnswerTotalAttempts), espacés de 0,5 / 1 / 2 s', async () => {
    const { peer, sent, timers, runTimers } = link({ delivery: async () => 'lost' });
    await peer.receiveDescription(remoteOffer, 1);
    const cadence: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      await flush();
      cadence.push(...timers.filter((timer) => timer.active).map((timer) => timer.ms));
      runTimers();
    }
    await flush();
    expect(cadence).toEqual([500, 1_000, 2_000]);
    expect(ANSWER_RESEND_DELAYS_MS).toEqual([500, 1_000, 2_000]);
    expect(sent.filter((signal) => signal.type === 'answer')).toHaveLength(4);
    expect(timers.filter((timer) => timer.active)).toEqual([]);
  });

  test('lien fermé : les minuteurs de renvoi sont éteints', async () => {
    const { peer, sent, timers, runTimers } = link({ delivery: async () => 'lost' });
    await peer.offer();
    await flush();
    expect(timers.some((timer) => timer.active)).toBe(true);
    peer.close();
    expect(timers.filter((timer) => timer.active)).toEqual([]);
    runTimers();
    expect(sent).toHaveLength(1);
  });

  test('une nouvelle époque éteint les renvois de la précédente', async () => {
    const { peer, fake, sent, runTimers } = link({ delivery: async () => 'lost' });
    await peer.offer();
    await flush();
    fake.setState('connected');
    peer.restartIce();
    await flush();
    await flush();
    expect(sent.filter((signal) => signal.negotiationId === 1)).toHaveLength(1);
    runTimers();
    await flush();
    expect(sent.filter((signal) => signal.negotiationId === 1)).toHaveLength(1);
    expect(sent.some((signal) => signal.negotiationId === 2)).toBe(true);
  });

  test('collision à la même époque : le pair poli qui cède ne renvoie plus son offre abandonnée', async () => {
    const { peer, sent, runTimers } = link({ delivery: async () => 'lost' });
    await peer.offer();
    await flush();
    await peer.receiveDescription(remoteOffer, 1);
    await flush();
    runTimers();
    await flush();
    expect(sent.filter((signal) => signal.type === 'offer')).toHaveLength(1);
    expect(sent.some((signal) => signal.type === 'answer')).toBe(true);
  });

  test('la réponse du pair arrête les renvois de l’offre', async () => {
    const { peer, sent, timers } = link({ delivery: async () => 'lost' });
    await peer.offer();
    await flush();
    await peer.receiveDescription({ type: 'answer', sdp: 'their-answer' }, 1);
    expect(timers.filter((timer) => timer.active)).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  test('une passerelle sans accusé (send synchrone) : un seul envoi, aucun minuteur', async () => {
    const { peer, sent, timers } = link();
    await peer.offer();
    await flush();
    expect(sent).toHaveLength(1);
    expect(timers.filter((timer) => timer.active)).toEqual([]);
  });

  test('rejeu d’une offre identique : la même réponse repart, sans renégocier', async () => {
    const { peer, fake, sent } = link();
    await peer.receiveDescription(remoteOffer, 1);
    const before = fake.calls.length;
    await peer.receiveDescription(remoteOffer, 1);
    const answers = sent.filter((signal) => signal.type === 'answer');
    expect(answers).toHaveLength(2);
    expect(answers[1]).toEqual(answers[0]);
    expect(fake.calls.length).toBe(before);
  });
});
