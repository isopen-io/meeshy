/**
 * DEUX APPAREILS DU MÊME COMPTE DÉCROCHENT (#26105, recette de #25742 et #26202).
 *
 * Les témoins de #25742 jouent sur des doubles de `fetchSockets`. Ici, VRAIES
 * sockets (client et serveur Socket.IO, salles réelles, validation Zod réelle,
 * tenue réelle dans le magasin) : un scénario par critère de l'issue. Seuls le
 * CallService et Prisma sont simulés, et ils tiennent l'état que la base
 * tiendrait. Ce harnais ne remplace pas la recette sur appareils : il ne joue
 * ni le média, ni la push, ni le comportement des applications.
 */

import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { createServer, Server as HTTPServer } from 'http';
import { AddressInfo } from 'net';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import { CallEventsHandler } from '../CallEventsHandler';
import { scrubHandshakeCredentials } from '../utils/handshake-credentials';
import { LOSING_DEVICE_WINDOW_MS } from '../call-device-holders';
import { getSocketRateLimiter } from '../../utils/socket-rate-limiter';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CallService } from '../../services/CallService';
import { openCallRingTables } from '../../__tests__/helpers/call-ring-policy-tables';

const CONV_ID = '507f1f77bcf86cd799439062';
const SDP = 'v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111';
const SETTLE_MS = 250;

type Signal = { readonly type: string; readonly from: string; readonly candidate?: string };
type Received = { readonly event: string; readonly payload: { readonly signal?: Signal; readonly takenOver?: boolean } };
type Line = { readonly userId: string; answeredAt: Date | null };
type CallState = { readonly caller: string; readonly type: 'direct' | 'group'; readonly lines: Line[]; answeredAt: Date | null; readonly joined: Set<string> };

const calls = new Map<string, CallState>();
const ended: string[] = [];
let nextCallId = '';

const stateOf = (callId: string): CallState => {
  const state = calls.get(callId);
  if (!state) throw new Error(`unknown call ${callId}`);
  return state;
};

const row = (callId: string, line: Line) => ({
  id: `${callId}:${line.userId}`,
  callSessionId: callId,
  participantId: `p-${line.userId}`,
  role: 'participant',
  joinedAt: new Date(),
  leftAt: null,
  answeredAt: line.answeredAt,
  isAudioEnabled: true,
  isVideoEnabled: false,
  connectionQuality: null,
  participant: { userId: line.userId, displayName: line.userId, user: { username: line.userId, displayName: line.userId, avatar: null } },
});

const session = (callId: string) => {
  const state = stateOf(callId);
  return {
    id: callId,
    conversationId: CONV_ID,
    mode: 'p2p',
    status: state.answeredAt ? 'active' : 'ringing',
    metadata: { type: 'audio' },
    initiatorId: state.caller,
    answeredAt: state.answeredAt,
    initiator: { id: state.caller, username: state.caller, displayName: state.caller, avatar: null },
    conversation: { type: state.type },
    participants: state.lines.map((line) => row(callId, line)),
  };
};

const callServiceStub = {
  initiateCall: async () => session(nextCallId),
  joinCall: async ({ callId, userId }: { callId: string; userId: string }) => {
    const rejoined = stateOf(callId).joined.has(userId);
    stateOf(callId).joined.add(userId);
    return { callSession: session(callId), iceServers: [], rejoined };
  },
  getCallSession: async (callId: string) => session(callId),
  endCall: async (callId: string) => {
    ended.push(callId);
    return { ...session(callId), status: 'ended', duration: 0, endReason: 'completed' };
  },
  resolveEndReason: () => 'completed',
  generateIceServers: () => [],
  getIceServerTtl: () => 86400,
  scheduleRingingTimeout: () => undefined,
  clearRingingTimeout: () => undefined,
  updateCallStatus: async (callId: string, status: string) => {
    if (status === 'active' && !stateOf(callId).answeredAt) stateOf(callId).answeredAt = new Date();
  },
  createCallSummaryMessage: async () => null,
  createLiveCallMessage: async () => null,
  persistCallStats: async () => undefined,
} as unknown as CallService;

const prismaStub = {
  ...openCallRingTables(),
  participant: {
    findFirst: async ({ where }: { where: { userId?: string } }) => ({ id: `p-${where.userId}` }),
    findMany: async () => [],
  },
  callSession: { findUnique: async () => ({ conversationId: CONV_ID }) },
  callParticipant: {
    findMany: async () => [],
    updateMany: async ({ where }: { where: { id: { in: string[] } } }) => {
      where.id.in.forEach((id) => {
        const [callId, userId] = id.split(':');
        const line = stateOf(callId).lines.find((candidate) => candidate.userId === userId);
        if (line) line.answeredAt = new Date();
      });
      return { count: where.id.in.length };
    },
  },
  user: { findMany: async () => [] },
} as unknown as PrismaClient;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const settle = () => sleep(SETTLE_MS);

function ack<T = { success?: boolean; data?: { callSession?: unknown; iceServers?: unknown } }>(socket: ClientSocket, event: string, payload: unknown): Promise<T> {
  return new Promise<T>((resolve) => socket.emit(event, payload, resolve));
}

type Device = { readonly socket: ClientSocket; readonly received: Received[] };

const signalsOf = (device: Device) =>
  device.received
    .filter((r) => r.event === CALL_EVENTS.SIGNAL)
    .map((r) => (r.payload.signal?.type === 'ice-candidate' ? r.payload.signal.candidate : r.payload.signal?.type));
const answersOf = (device: Device) => signalsOf(device).filter((type) => type === 'answer').length;
const answeredElsewhereCount = (device: Device) => device.received.filter((r) => r.event === CALL_EVENTS.ALREADY_ANSWERED).length;
const toldAnsweredElsewhere = (device: Device) => answeredElsewhereCount(device) > 0;
const arrivalsOf = (device: Device) => device.received.filter((r) => r.event === CALL_EVENTS.PARTICIPANT_JOINED).length;
const takenOverMarks = (device: Device) => device.received.filter((r) => r.event === CALL_EVENTS.ALREADY_ANSWERED && r.payload.takenOver === true).length;

const candidateLine = (n: number) => `candidate:${n} 1 udp 2122260223 10.0.0.${n} 5000${n} typ host`;
const signal = (from: string, to: string, type: 'offer' | 'answer') => ({ type, from, to, sdp: SDP });
const candidate = (from: string, to: string, n: number) => ({ type: 'ice-candidate', from, to, candidate: candidateLine(n), sdpMid: '0', sdpMLineIndex: 0 });

describe('#26105 — deux appareils du même compte décrochent, sur de vraies sockets', () => {
  let httpServer: HTTPServer;
  let io: SocketIOServer;
  let handler: CallEventsHandler;
  let port: number;
  let skewMs = 0;
  let sequence = 0;
  const clients: ClientSocket[] = [];
  const userBySocket = new Map<string, string>();

  beforeAll(async () => {
    const realNow = Date.now.bind(Date);
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + skewMs);
    httpServer = createServer();
    io = new SocketIOServer(httpServer);
    handler = new CallEventsHandler(prismaStub, callServiceStub);
    io.on('connection', (socket) => {
      const userId = socket.handshake.auth.userId as string;
      // Une seule horloge, comme en production : la naissance de la socket suit le même `Date.now` que la tenue.
      socket.handshake.issued = Date.now();
      // La porte d'authentification réelle assainit le handshake : la règle ne doit lire que ce qui survit.
      scrubHandshakeCredentials(socket);
      userBySocket.set(socket.id, userId);
      void socket.join(ROOMS.user(userId));
      handler.setupCallEvents(socket, io, (socketId) => userBySocket.get(socketId));
    });
    await new Promise<void>((resolve) => httpServer.listen(0, () => {
      port = (httpServer.address() as AddressInfo).port;
      resolve();
    }));
  });

  afterAll(async () => {
    clients.forEach((c) => c.disconnect());
    handler?.destroy();
    getSocketRateLimiter().destroy();
    io?.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    jest.restoreAllMocks();
  });

  const device = async (userId: string, userAgent?: string): Promise<Device> => {
    const socket = ioClient(`http://localhost:${port}`, {
      transports: ['websocket'],
      auth: { userId },
      reconnection: false,
      ...(userAgent ? { extraHeaders: { 'user-agent': userAgent } } : {}),
    });
    clients.push(socket);
    const received: Received[] = [];
    socket.onAny((event: string, payload: Received['payload']) => received.push({ event, payload }));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('connect timeout')), 5_000);
      socket.on('connect', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    return { socket, received };
  };

  /** Un appel qui sonne : l'appelant a invité, et `rejoint` chaque appareil donné. */
  const ringing = async (options: { readonly callees?: number; readonly others?: number } = {}) => {
    const n = ++sequence;
    const callId = `507f1f77bcf86cd79943${9000 + n}`;
    const caller = `caller-${n}`;
    const callee = `callee-${n}`;
    const others = Array.from({ length: options.others ?? 0 }, (_, i) => `member${i}-${n}`);
    calls.set(callId, {
      caller,
      type: others.length > 0 ? 'group' : 'direct',
      lines: [caller, callee, ...others].map((userId) => ({ userId, answeredAt: null })),
      answeredAt: null,
      joined: new Set([caller]),
    });
    nextCallId = callId;
    const callerDevice = await device(caller);
    const phones: Device[] = [];
    for (let i = 0; i < (options.callees ?? 2); i += 1) phones.push(await device(callee));
    await ack(callerDevice.socket, CALL_EVENTS.INITIATE, { conversationId: CONV_ID, type: 'audio' });
    for (const phone of phones) await ack(phone.socket, CALL_EVENTS.JOIN, { callId, onRing: true });
    await ack(callerDevice.socket, CALL_EVENTS.SIGNAL, { callId, signal: signal(caller, callee, 'offer') });
    await settle();
    return { callId, caller, callee, others, callerDevice, phones };
  };

  const send = (from: Device, callId: string, payload: unknown) => ack(from.socket, CALL_EVENTS.SIGNAL, { callId, signal: payload });
  const join = (who: Device, callId: string) => ack(who.socket, CALL_EVENTS.JOIN, { callId });
  /** Jointure née d'un geste (« reprendre ici ») : elle porte la marque additive `takeOver`. */
  const resume = (who: Device, callId: string) => ack(who.socket, CALL_EVENTS.JOIN, { callId, takeOver: true });

  it.each([['dans le même instant', 0], ['à 400 ms d’écart', 400]])(
    'web + Android décrochent %s : un seul flux atteint l’appelant, l’autre apprend « décroché ailleurs »',
    async (_label, gapMs) => {
      const { callId, caller, callee, callerDevice, phones: [web, android] } = await ringing();

      const first = send(web, callId, signal(callee, caller, 'answer'));
      if (gapMs > 0) await sleep(gapMs);
      const second = send(android, callId, signal(callee, caller, 'answer'));
      const acks = await Promise.all([first, second]);
      await settle();

      expect(acks.map((a) => a.success)).toEqual([true, true]);
      expect(answersOf(callerDevice)).toBe(1);
      expect([web, android].filter(toldAnsweredElsewhere)).toHaveLength(1);
      const [winner, loser] = toldAnsweredElsewhere(web) ? [android, web] : [web, android];
      expect([web, android, callerDevice].map(takenOverMarks)).toEqual([0, 0, 0]);

      await send(winner, callId, candidate(callee, caller, 1));
      await send(loser, callId, candidate(callee, caller, 2));
      await send(callerDevice, callId, candidate(caller, callee, 3));
      await settle();

      expect(signalsOf(callerDevice)).toEqual(['answer', candidateLine(1)]);
      expect(signalsOf(winner)).toEqual(['offer', candidateLine(3)]);
      expect(signalsOf(loser)).toEqual(['offer']);
    },
    20_000,
  );

  it('l’appareil perdant qui refuse, raccroche ou rejoint ne coupe rien et reste hors de la salle', async () => {
    const { callId, caller, callee, callerDevice, phones: [winner, loser] } = await ringing();
    await send(winner, callId, signal(callee, caller, 'answer'));
    await settle();

    const mirrored = answeredElsewhereCount(loser);
    const hangup = await ack(loser.socket, CALL_EVENTS.END, { callId, reason: 'rejected' });
    const toldAtHangup = answeredElsewhereCount(loser) - mirrored;
    const rejoin = await join(loser, callId);
    const toldAtRejoin = answeredElsewhereCount(loser) - mirrored - toldAtHangup;
    await send(callerDevice, callId, candidate(caller, callee, 1));
    await settle();

    expect(mirrored).toBe(1);
    expect([toldAtHangup, toldAtRejoin]).toEqual([1, 1]);
    expect(hangup.success).toBe(true);
    expect(rejoin.success).toBe(true);
    expect(rejoin.data?.callSession).toBeDefined();
    expect(rejoin.data?.iceServers).toBeDefined();
    expect(ended).not.toContain(callId);
    expect(callerDevice.received.some((r) => r.event === CALL_EVENTS.ENDED)).toBe(false);
    expect(signalsOf(winner)).toEqual(['offer', candidateLine(1)]);
    expect(signalsOf(loser)).toEqual(['offer']);
  }, 20_000);

  it('iOS + web : l’iPhone déjà connecté au décroché, qui rejoint APRÈS sans `onRing`, est refusé', async () => {
    const { callId, caller, callee, callerDevice, phones: [web] } = await ringing({ callees: 1 });
    const iphone = await device(callee);
    await send(web, callId, signal(callee, caller, 'answer'));
    await settle();

    const mirrored = answeredElsewhereCount(iphone);
    await join(iphone, callId);
    const toldAtJoin = answeredElsewhereCount(iphone) - mirrored;
    await send(callerDevice, callId, candidate(caller, callee, 1));
    await settle();

    expect(mirrored).toBe(1);
    expect(toldAtJoin).toBe(1);
    expect(signalsOf(web)).toEqual(['offer', candidateLine(1)]);
    expect(signalsOf(iphone)).toEqual([]);
  }, 20_000);

  it('l’iPhone dont la socket naît APRÈS le décroché et rejoint sans `onRing` ne fait que sonner : le web garde l’appel, sans marque de reprise (#24484)', async () => {
    const { callId, caller, callee, callerDevice, phones: [web] } = await ringing({ callees: 1 });
    await send(web, callId, signal(callee, caller, 'answer'));
    await settle();

    const iphone = await device(callee);
    await join(iphone, callId);
    await send(callerDevice, callId, candidate(caller, callee, 1));
    await send(web, callId, candidate(callee, caller, 2));
    await settle();

    expect(answeredElsewhereCount(web)).toBe(0);
    expect(takenOverMarks(web)).toBe(0);
    expect(signalsOf(web)).toEqual(['offer', candidateLine(1)]);
    expect(signalsOf(callerDevice)).toEqual(['answer', candidateLine(2)]);

    skewMs += LOSING_DEVICE_WINDOW_MS + 1_000; // sous le battement engine.io (45 s) : au-delà, le client se coupe tout seul
    await send(web, callId, candidate(callee, caller, 3));
    await settle();
    expect(takenOverMarks(web)).toBe(0);
    expect(signalsOf(callerDevice)).toEqual(['answer', candidateLine(2), candidateLine(3)]);

    const hangup = await ack(web.socket, CALL_EVENTS.END, { callId, reason: 'completed' });
    await settle();
    expect(hangup.success).toBe(true);
    expect(ended).toContain(callId);
  }, 20_000);

  it('l’iPhone né après le décroché qui rejoint sans preuve n’est pas annoncé à l’appelant : le média n’est pas renégocié (#26717)', async () => {
    const { callId, caller, callee, callerDevice, phones: [web] } = await ringing({ callees: 1 });
    await send(web, callId, signal(callee, caller, 'answer'));
    await settle();
    const before = arrivalsOf(callerDevice);

    const iphone = await device(callee);
    const joined = await join(iphone, callId);
    await settle();

    expect(joined.success).toBe(true);
    expect(joined.data?.callSession).toBeDefined();
    expect(joined.data?.iceServers).toBeDefined();
    expect(arrivalsOf(callerDevice)).toBe(before);
    expect(arrivalsOf(web)).toBe(0);
  }, 20_000);

  it.each([
    ['marquée `takeOver`', { takeOver: true }, 0, false],
    ['au média gardé', { mediaConnectionKept: true }, 0, false],
    ['sans preuve, le détenteur disparu', {}, 0, true],
    ['sans preuve, passé la fenêtre où une jointure est encore une sonnerie en retard', {}, LOSING_DEVICE_WINDOW_MS + 1_000, false],
  ])(
    'une jointure %s reste annoncée à l’appelant (#26717)',
    async (_label, marks, wait, holderGone) => {
      const { callId, caller, callee, callerDevice, phones: [web] } = await ringing({ callees: 1 });
      await send(web, callId, signal(callee, caller, 'answer'));
      await settle();
      if (holderGone) web.socket.disconnect();
      await settle();
      skewMs += wait;
      const before = arrivalsOf(callerDevice);

      const back = await device(callee);
      await ack(back.socket, CALL_EVENTS.JOIN, { callId, ...marks });
      await settle();

      expect(arrivalsOf(callerDevice)).toBe(before + 1);
    },
    20_000,
  );

  it('audit #26717 — la reconnexion muette (ancienne socket encore tenue) reçoit la relance ICE du pair et sa réponse lui parvient', async () => {
    const { callId, caller, callee, callerDevice, phones: [web] } = await ringing({ callees: 1 });
    await send(web, callId, signal(callee, caller, 'answer'));
    await settle();
    skewMs += 5_000;
    const before = arrivalsOf(callerDevice);

    const back = await device(callee);
    await join(back, callId);
    await settle();
    expect(arrivalsOf(callerDevice)).toBe(before);

    await send(callerDevice, callId, signal(caller, callee, 'offer'));
    await settle();
    await send(back, callId, signal(callee, caller, 'answer'));
    await settle();

    expect(signalsOf(back)).toContain('offer');
    expect(answersOf(callerDevice)).toBe(2);
    expect(toldAnsweredElsewhere(back)).toBe(false);
  }, 20_000);

  it('en groupe, l’arrivée d’un nouveau membre après le décroché s’annonce (#26717)', async () => {
    const { callId, caller, callee, others: [member], callerDevice, phones: [web] } = await ringing({ callees: 1, others: 1 });
    await send(web, callId, signal(callee, caller, 'answer'));
    await settle();
    const before = arrivalsOf(callerDevice);

    await join(await device(member), callId);
    await settle();

    expect(arrivalsOf(callerDevice)).toBe(before + 1);
  }, 20_000);

  it('l’iPhone né après le décroché qui DÉCROCHE à son tour (réponse SDP) prend l’appel : le web l’apprend, et son raccroché ne coupe rien (#24484, #26247)', async () => {
    const { callId, caller, callee, callerDevice, phones: [web] } = await ringing({ callees: 1 });
    await send(web, callId, signal(callee, caller, 'answer'));
    await settle();

    const iphone = await device(callee);
    await join(iphone, callId);
    await settle();
    expect(takenOverMarks(web)).toBe(0);

    await send(iphone, callId, signal(callee, caller, 'answer'));
    await send(callerDevice, callId, candidate(caller, callee, 1));
    await settle();

    expect(takenOverMarks(web)).toBe(1);
    expect(toldAnsweredElsewhere(iphone)).toBe(false);
    expect(answersOf(callerDevice)).toBe(2);
    expect(signalsOf(web)).toEqual(['offer']);
    expect(signalsOf(iphone)).toContain(candidateLine(1));

    skewMs += LOSING_DEVICE_WINDOW_MS + 1_000;
    const hangup = await ack(web.socket, CALL_EVENTS.END, { callId, reason: 'completed' });
    web.socket.emit(CALL_EVENTS.LEAVE, { callId });
    await settle();

    expect(hangup.success).toBe(true);
    expect(ended).not.toContain(callId);
    expect(callerDevice.received.some((r) => r.event === CALL_EVENTS.ENDED)).toBe(false);
    expect(callerDevice.received.some((r) => r.event === CALL_EVENTS.PARTICIPANT_LEFT)).toBe(false);
  }, 20_000);

  it.each([
    ['la passerelle a vu la coupure', true, {}],
    ['la passerelle tient encore l’ancienne socket, retour marqué `takeOver`', false, { takeOver: true }],
    ['la passerelle tient encore l’ancienne socket, média gardé', false, { mediaConnectionKept: true }],
  ])(
    'l’appareil gagnant perd son réseau 5 s puis revient sur une socket neuve (%s) : il reprend l’appel',
    async (_label, dropSeen, marks) => {
      const { callId, caller, callee, callerDevice, phones: [winner, loser] } = await ringing();
      await send(winner, callId, signal(callee, caller, 'answer'));
      await settle();

      if (dropSeen) winner.socket.disconnect();
      await settle();
      skewMs += 5_000;
      const back = await device(callee);
      await ack(back.socket, CALL_EVENTS.JOIN, { callId, ...marks });
      await send(back, callId, candidate(callee, caller, 1));
      await send(callerDevice, callId, candidate(caller, callee, 2));
      await join(loser, callId);
      await send(loser, callId, candidate(callee, caller, 3));
      await settle();

      expect(toldAnsweredElsewhere(back)).toBe(false);
      expect(signalsOf(back)).toContain(candidateLine(2));
      expect(signalsOf(callerDevice)).toEqual(['answer', candidateLine(1)]);
      expect(signalsOf(loser)).toEqual(['offer']);
      expect(signalsOf(winner)).toEqual(['offer']);
    },
    20_000,
  );

  it('un client d’avant revient sans marque pendant que la passerelle tient encore l’ancienne socket : l’appel continue, personne n’est dépossédé', async () => {
    const { callId, caller, callee, callerDevice, phones: [winner, loser] } = await ringing();
    await send(winner, callId, signal(callee, caller, 'answer'));
    await settle();

    skewMs += 5_000;
    const back = await device(callee);
    await join(back, callId);
    await send(back, callId, candidate(callee, caller, 1));
    await send(callerDevice, callId, candidate(caller, callee, 2));
    await join(loser, callId);
    await send(loser, callId, candidate(callee, caller, 3));
    await settle();

    expect(toldAnsweredElsewhere(back)).toBe(false);
    expect(takenOverMarks(winner)).toBe(0);
    expect(signalsOf(back)).toContain(candidateLine(2));
    expect(signalsOf(callerDevice)).toEqual(['answer', candidateLine(1)]);
    expect(signalsOf(loser)).toEqual(['offer']);
  }, 20_000);

  it('plus de 30 s après le décroché, l’autre appareil rejoint volontairement et reprend l’appel', async () => {
    const { callId, caller, callee, callerDevice, phones: [first, second] } = await ringing();
    await send(first, callId, signal(callee, caller, 'answer'));
    await settle();

    skewMs += LOSING_DEVICE_WINDOW_MS + 1_000;
    const toldBefore = second.received.filter((r) => r.event === CALL_EVENTS.ALREADY_ANSWERED).length;
    await resume(second, callId);
    await send(second, callId, candidate(callee, caller, 1));
    await send(callerDevice, callId, candidate(caller, callee, 2));
    await settle();

    expect(second.received.filter((r) => r.event === CALL_EVENTS.ALREADY_ANSWERED)).toHaveLength(toldBefore);
    expect(signalsOf(second)).toContain(candidateLine(2));
    expect(signalsOf(callerDevice)).toEqual(['answer', candidateLine(1)]);
    expect(signalsOf(first)).toEqual(['offer']);
    expect(takenOverMarks(first)).toBe(1);
  }, 20_000);

  it('l’ancien tenant évincé est prévenu avec la marque de reprise, et son call:end comme son call:leave ne terminent rien', async () => {
    const { callId, caller, callee, callerDevice, phones: [first, second] } = await ringing();
    await send(first, callId, signal(callee, caller, 'answer'));
    await settle();
    skewMs += LOSING_DEVICE_WINDOW_MS + 1_000;
    await resume(second, callId);
    await settle();

    expect(takenOverMarks(first)).toBe(1);
    expect(takenOverMarks(second)).toBe(0);
    expect(takenOverMarks(callerDevice)).toBe(0);

    const hangup = await ack(first.socket, CALL_EVENTS.END, { callId, reason: 'completed' });
    first.socket.emit(CALL_EVENTS.LEAVE, { callId });
    await send(first, callId, candidate(callee, caller, 9));
    await send(first, callId, signal(callee, caller, 'offer'));
    await settle();

    expect(hangup.success).toBe(true);
    expect(ended).not.toContain(callId);
    expect(callerDevice.received.some((r) => r.event === CALL_EVENTS.ENDED)).toBe(false);
    expect(signalsOf(callerDevice)).toEqual(['answer']);
  }, 20_000);

  it('l’ancien tenant dépossédé qui renvoie une RÉPONSE SDP ne reprend pas l’appel et n’atteint pas l’appelant', async () => {
    const { callId, caller, callee, callerDevice, phones: [first, second] } = await ringing();
    await send(first, callId, signal(callee, caller, 'answer'));
    await settle();
    skewMs += LOSING_DEVICE_WINDOW_MS + 1_000;
    await resume(second, callId);
    await settle();

    await send(first, callId, signal(callee, caller, 'answer'));
    await settle();

    expect(signalsOf(callerDevice)).toEqual(['answer']);
    expect(takenOverMarks(second)).toBe(0);
  }, 20_000);

  it('l’appareil de l’APPELANT dépossédé qui renvoie une RÉPONSE SDP n’atteint pas l’appelé', async () => {
    const { callId, caller, callee, callerDevice, phones: [first] } = await ringing({ callees: 1 });
    await send(first, callId, signal(callee, caller, 'answer'));
    await settle();
    const laptop = await device(caller);
    await join(laptop, callId);
    await settle();
    const before = signalsOf(first).length;

    await send(callerDevice, callId, signal(caller, callee, 'answer'));
    await settle();

    expect(signalsOf(first)).toHaveLength(before);
  }, 20_000);

  it('l’ancien tenant qui REJOINT de lui-même reprend l’appel : c’est l’autre qui est prévenu, et son raccroché redevient inoffensif', async () => {
    const { callId, caller, callee, phones: [first, second] } = await ringing();
    await send(first, callId, signal(callee, caller, 'answer'));
    await settle();
    skewMs += LOSING_DEVICE_WINDOW_MS + 1_000;
    await resume(second, callId);
    await resume(first, callId);
    await settle();

    expect(takenOverMarks(second)).toBe(1);
    const secondHangup = await ack(second.socket, CALL_EVENTS.END, { callId, reason: 'completed' });
    await settle();
    expect(secondHangup.success).toBe(true);
    expect(ended).not.toContain(callId);

    await ack(first.socket, CALL_EVENTS.END, { callId, reason: 'completed' });
    await settle();
    expect(ended).toContain(callId);
  }, 20_000);

  it('l’APPELANT qui reprend son appel depuis un autre appareil : l’ancien est prévenu et son raccroché ne coupe rien', async () => {
    const { callId, caller, callee, callerDevice, phones: [first] } = await ringing({ callees: 1 });
    await send(first, callId, signal(callee, caller, 'answer'));
    await settle();

    const laptop = await device(caller);
    await join(laptop, callId);
    await settle();
    expect(takenOverMarks(callerDevice)).toBe(1);
    const hangup = await ack(callerDevice.socket, CALL_EVENTS.END, { callId, reason: 'completed' });
    await settle();

    expect(hangup.success).toBe(true);
    expect(ended).not.toContain(callId);
  }, 20_000);

  it('en groupe, le décroché d’un autre membre ne refuse personne', async () => {
    const { callId, caller, callee, others: [member], callerDevice, phones: [web, android] } = await ringing({ others: 1 });
    const memberDevice = await device(member);
    await join(memberDevice, callId);
    await send(memberDevice, callId, signal(member, caller, 'answer'));
    await settle();

    await join(web, callId);
    await join(android, callId);
    expect([web, android].some(toldAnsweredElsewhere)).toBe(false);

    await send(web, callId, signal(callee, caller, 'answer'));
    await settle();

    expect(answersOf(callerDevice)).toBe(2);
    expect(toldAnsweredElsewhere(web)).toBe(false);
    expect(toldAnsweredElsewhere(memberDevice)).toBe(false);
    expect(toldAnsweredElsewhere(android)).toBe(true);
  }, 20_000);

  const LAPTOP = 'Mozilla/5.0 (X11; Linux x86_64) meeshy-web';
  const PHONE = 'Meeshy/2.0 CFNetwork Darwin';
  const toldTakenOver = (device: Device) => takenOverMarks(device) > 0;

  /** A décroche sur l'ordinateur, le réseau coupe, le téléphone reprend par un geste. */
  const takenAway = async (options: { readonly cutSeen: boolean; readonly wait?: number; readonly byCaller?: boolean }) => {
    const { callId, caller, callee, callerDevice, phones: [web] } = await ringing({ callees: 1 });
    const owner = options.byCaller ? caller : callee;
    const peer = options.byCaller ? callee : caller;
    const holder = options.byCaller ? callerDevice : web;
    await send(web, callId, signal(callee, caller, 'answer'));
    await settle();
    // L'appareil qui tient l'appel est l'ordinateur : ouvert APRÈS le décroché (connecté avant, il en serait un perdant), il l'a repris avant la coupure.
    const laptop = await device(owner, LAPTOP);
    await resume(laptop, callId);
    await settle();
    expect(toldTakenOver(holder)).toBe(true);
    holder.socket.disconnect();
    if (options.cutSeen) laptop.socket.disconnect();
    await settle();
    skewMs += options.wait ?? 5_000;
    const phone = await device(owner, PHONE);
    await resume(phone, callId);
    await settle();
    const other = options.byCaller ? web : callerDevice;
    return { callId, owner, peer, laptop, phone, other };
  };

  it.each([
    ['la coupure vue, retour au média gardé (Android)', { cutSeen: true }, { mediaConnectionKept: true }],
    ['la coupure vue, retour sans marque (web, iOS)', { cutSeen: true }, {}],
    ['la coupure vue plus de 30 s après, retour sans marque', { cutSeen: true, wait: LOSING_DEVICE_WINDOW_MS + 1_000 }, {}],
    ['l’ancienne socket encore tenue, retour au média gardé', { cutSeen: false, wait: LOSING_DEVICE_WINDOW_MS + 1_000 }, { mediaConnectionKept: true }],
    ['côté appelant, retour au média gardé', { cutSeen: true, byCaller: true }, { mediaConnectionKept: true }],
    ['côté appelant, retour sans marque', { cutSeen: true, byCaller: true }, {}],
  ])(
    '#26712 — coupure, reprise sur un autre appareil, retour (%s) : l’appareil choisi garde l’appel',
    async (_label, cut, marks) => {
      const { callId, owner, peer, phone, other } = await takenAway(cut);
      skewMs += 2_000;
      const back = await device(owner, LAPTOP);
      const before = arrivalsOf(other);

      const joined = await ack(back.socket, CALL_EVENTS.JOIN, { callId, ...marks });
      await settle();

      expect(joined.success).toBe(true);
      expect(takenOverMarks(back)).toBe(1);
      expect(toldTakenOver(phone)).toBe(false);
      expect(arrivalsOf(other)).toBe(before);

      // Sous le battement engine.io (45 s) au total : au-delà, le client de test se coupe tout seul.
      if (!('wait' in cut)) skewMs += LOSING_DEVICE_WINDOW_MS + 1_000;
      const heard = signalsOf(other).length;
      await send(back, callId, signal(owner, peer, 'offer'));
      await send(back, callId, candidate(owner, peer, 7));
      await settle();
      expect(signalsOf(other)).toHaveLength(heard);

      await send(phone, callId, candidate(owner, peer, 1));
      await send(other, callId, candidate(peer, owner, 2));
      await settle();
      expect(signalsOf(other)).toContain(candidateLine(1));
      expect(signalsOf(phone)).toContain(candidateLine(2));
      expect(signalsOf(back)).not.toContain(candidateLine(2));
    },
    20_000,
  );

  it('#26712 — #9223 : le revenant écarté, sa jointure sans marque SUIVANTE (le « Rejoindre » d’iOS) reprend l’appel comme avant', async () => {
    const { callId, owner, peer, other } = await takenAway({ cutSeen: true });
    skewMs += 2_000;
    const back = await device(owner, LAPTOP);
    await join(back, callId);
    await settle();
    expect(takenOverMarks(back)).toBe(1);

    skewMs += LOSING_DEVICE_WINDOW_MS + 1_000;
    const again = await join(back, callId);
    await settle();

    expect(again.success).toBe(true);
    expect(takenOverMarks(back)).toBe(1);
    await send(back, callId, candidate(owner, peer, 9));
    await settle();
    expect(takenOverMarks(back)).toBe(1);
    expect(signalsOf(other)).toContain(candidateLine(9));
  }, 20_000);

  it('#26712 — l’appareil choisi qui perd à son tour le réseau revient : il garde l’appel, même l’ancienne socket encore tenue', async () => {
    const { callId, owner, phone } = await takenAway({ cutSeen: true });
    skewMs += 5_000;
    const back = await device(owner, PHONE);

    await join(back, callId);
    await settle();

    expect(toldAnsweredElsewhere(back)).toBe(false);
    expect(toldAnsweredElsewhere(phone)).toBe(false);
  }, 20_000);

  it('#26712 — l’appareil choisi parti de l’appel : le retour de l’autre est inchangé', async () => {
    const { callId, owner, phone } = await takenAway({ cutSeen: true });
    phone.socket.disconnect();
    await settle();
    skewMs += 5_000;
    const back = await device(owner, LAPTOP);

    await ack(back.socket, CALL_EVENTS.JOIN, { callId, mediaConnectionKept: true });
    await settle();

    expect(toldAnsweredElsewhere(back)).toBe(false);
  }, 20_000);

  it('#26712 — #9223 : l’appareil à qui un geste a pris l’appel CONNECTÉ, revenu sur une socket neuve, rejoint sans marque comme avant (un geste iOS ne marque rien)', async () => {
    const { callId, caller, callee, phones: [web] } = await ringing({ callees: 1 });
    await send(web, callId, signal(callee, caller, 'answer'));
    await settle();
    const laptop = await device(callee, LAPTOP);
    await resume(laptop, callId);
    await settle();
    expect(toldTakenOver(web)).toBe(true);
    web.socket.disconnect();
    await settle();
    skewMs += LOSING_DEVICE_WINDOW_MS + 1_000;
    const back = await device(callee);

    const joined = await join(back, callId);
    await settle();

    expect(joined.success).toBe(true);
    expect(toldAnsweredElsewhere(back)).toBe(false);
    expect(toldTakenOver(laptop)).toBe(false);
  }, 20_000);

  it('#26712 — un geste d’un client d’avant, sur une socket ouverte avant la reprise, garde son comportement', async () => {
    const { callId, caller, callee, callerDevice, phones: [web] } = await ringing({ callees: 1 });
    await send(web, callId, signal(callee, caller, 'answer'));
    await settle();
    const tablet = await device(callee, LAPTOP);
    skewMs += LOSING_DEVICE_WINDOW_MS + 1_000;
    const phone = await device(callee, PHONE);
    await resume(phone, callId);
    await settle();

    await join(tablet, callId);
    await settle();

    expect(toldAnsweredElsewhere(tablet)).toBe(false);
    expect(callerDevice.received.some((r) => r.event === CALL_EVENTS.ENDED)).toBe(false);
  }, 20_000);
});
