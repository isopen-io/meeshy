/**
 * #13935 — le câblage de la porte socket du talkie (contre-audit #14459, F5) : un invité
 * est refusé, un relais par `io`, la coupure fermée quand le cache partagé attendu est
 * injoignable, le limiteur qui suit le client Redis, la présence demandée avec le rôle.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

const mockLogger = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => mockLogger },
}));

const cacheState = { available: true, client: 'redis-A' as unknown, cut: null as string | null };
jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: () => ({
    get: async () => cacheState.cut,
    isAvailable: () => cacheState.available,
    getNativeClient: () => cacheState.client,
  }),
}));

const limiterClients: unknown[] = [];
jest.mock('../../../utils/rate-limiter.js', () => ({
  ...jest.requireActual<typeof import('../../../utils/rate-limiter.js')>('../../../utils/rate-limiter.js'),
  createCustomRateLimiter: (_config: unknown, client: unknown) => {
    limiterClients.push(client);
    return { consume: async () => ({ limit: 30, remaining: 29, reset: 0 }) };
  },
}));

const resolveForTarget = jest.fn(async (_viewer: unknown, _target: unknown) => ({ showOnline: true, showLastSeenTimestamp: true }));
jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTarget }),
}));

const pushState = {
  transports: { apns: true, fcm: true },
  results: [] as Array<{ success: boolean; tokenId: string; error?: string }>,
};
jest.mock('../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({
    deliveryTransports: async () => pushState.transports,
    sendToUser: async () => pushState.results,
  }),
}));

type GateDeps = { presenceServed: (viewer: { userId: string; role: string }, targetId: string) => Promise<boolean> };
type GateVerdict = { ok: true } | { ok: false; code: string; message: string; cause: string };
const judgeTalkie = jest.fn(async (deps: GateDeps): Promise<GateVerdict> => {
  await deps.presenceServed({ userId: FROM, role: 'ADMIN' }, TO);
  return { ok: true };
});
jest.mock('../../../services/talkie/talkieGate', () => ({
  ...(jest.requireActual('../../../services/talkie/talkieGate') as object),
  judgeTalkie: (deps: GateDeps) => judgeTalkie(deps),
}));

import { listenTalkie, TALKIE_HEARD_RELAY, talkieHandlerDeps } from '../../../socketio/handlers/TalkieHandler';

const FROM = '507f1f77bcf86cd799439011';
const TO = '507f1f77bcf86cd799439022';

function fakeIo() {
  const emissions: Array<{ room: string; event: string }> = [];
  return {
    emissions,
    io: {
      to: (room: string) => ({ emit: (event: string) => { emissions.push({ room, event }); } }),
      in: () => ({ fetchSockets: async () => [{}] }),
    },
  };
}

function fakeSocket(id: string) {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  return {
    id,
    on: (event: string, listener: (...args: unknown[]) => void) => { handlers.set(event, listener); },
    start: (payload: unknown) => new Promise<Record<string, unknown>>((resolve) => handlers.get('talkie:start')!(payload, resolve)),
  };
}

const depsFor = (io: object, users: Record<string, { isAnonymous: boolean }>) =>
  talkieHandlerDeps({
    prisma: {} as never,
    io: io as never,
    socketToUser: new Map(Object.keys(users).map((userId) => [`sock-${userId}`, userId])),
    connectedUsers: new Map(Object.entries(users)),
  });

beforeEach(() => {
  cacheState.available = true;
  cacheState.client = 'redis-A';
  cacheState.cut = null;
  limiterClients.length = 0;
  jest.clearAllMocks();
});
afterEach(() => { delete process.env.REDIS_URL; });

describe('TalkieHandler — le câblage', () => {
  it('un invité (participant anonyme) est refusé : TALKIE_NOT_ALLOWED, la porte n’est même pas jugée', async () => {
    const { io } = fakeIo();
    const deps = depsFor(io, { [FROM]: { isAnonymous: true } });
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, deps);

    expect(await socket.start({ toUserId: TO, codec: 'aac-adts' })).toMatchObject({ success: false, code: 'TALKIE_NOT_ALLOWED' });
    expect(judgeTalkie).not.toHaveBeenCalled();
  });

  it('une socket inconnue est refusée de même', async () => {
    const { io } = fakeIo();
    const socket = fakeSocket('sock-inconnue');
    listenTalkie(socket, depsFor(io, {}));

    expect(await socket.start({ toUserId: TO, codec: 'aac-adts' })).toMatchObject({ success: false, code: 'TALKIE_NOT_ALLOWED' });
  });

  it('un seul relais par io : un second appel rend le même', () => {
    const { io } = fakeIo();
    expect(depsFor(io, {}).relay).toBe(depsFor(io, {}).relay);
  });

  it('REDIS_URL posé et cache partagé injoignable : l’ouverture est refusée (TALKIE_UNAVAILABLE)', async () => {
    process.env.REDIS_URL = 'redis://staging';
    cacheState.available = false;
    const { io, emissions } = fakeIo();
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, depsFor(io, { [FROM]: { isAnonymous: false } }));

    expect(await socket.start({ toUserId: TO, codec: 'aac-adts' })).toMatchObject({ success: false, code: 'TALKIE_UNAVAILABLE' });
    expect(emissions).toEqual([]);
  });

  it('sans REDIS_URL, le repli mémoire n’empêche pas d’ouvrir', async () => {
    cacheState.available = false;
    const { io } = fakeIo();
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, depsFor(io, { [FROM]: { isAnonymous: false } }));

    expect(await socket.start({ toUserId: TO, codec: 'aac-adts' })).toMatchObject({ success: true });
  });

  it('le limiteur suit le client Redis du moment : un client qui change recrée le limiteur', async () => {
    const { io } = fakeIo();
    const deps = depsFor(io, { [FROM]: { isAnonymous: false } });
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, deps);
    await socket.start({ toUserId: TO, codec: 'aac-adts' });
    await socket.start({ toUserId: TO, codec: 'aac-adts' });
    cacheState.client = 'redis-B';
    await socket.start({ toUserId: TO, codec: 'aac-adts' });

    expect(limiterClients).toEqual(['redis-A', 'redis-B']);
    deps.relay.dispose();
  });

  it('la présence est demandée pour l’émetteur, avec le rôle lu par la porte', async () => {
    const { io } = fakeIo();
    const deps = depsFor(io, { [FROM]: { isAnonymous: false } });
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, deps);
    await socket.start({ toUserId: TO, codec: 'aac-adts' });

    expect(resolveForTarget).toHaveBeenCalledWith({ userId: FROM, role: 'ADMIN' }, { id: TO });
    deps.relay.dispose();
  });
});

describe('#17131 — un refus de la porte laisse une ligne de journal', () => {
  it('le refus est journalisé avec son code, sa cause et la paire ; la cause ne part pas au client', async () => {
    judgeTalkie.mockResolvedValueOnce({ ok: false, code: 'TALKIE_FALLBACK_VOICE', message: 'Envoie un message vocal', cause: 'not-connected' });
    const { io } = fakeIo();
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, depsFor(io, { [FROM]: { isAnonymous: false } }));

    const ack = await socket.start({ toUserId: TO, codec: 'aac-adts' });

    expect(ack).toEqual({ success: false, error: 'Envoie un message vocal', code: 'TALKIE_FALLBACK_VOICE' });
    expect(mockLogger.info).toHaveBeenCalledWith('[TALKIE_REFUSED]', { code: 'TALKIE_FALLBACK_VOICE', cause: 'not-connected', fromUserId: FROM, toUserId: TO });
  });

  it('une porte ouverte ne journalise aucun refus', async () => {
    const { io } = fakeIo();
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, depsFor(io, { [FROM]: { isAnonymous: false } }));

    await socket.start({ toUserId: TO, codec: 'aac-adts' });

    expect(mockLogger.info).not.toHaveBeenCalledWith('[TALKIE_REFUSED]', expect.anything());
  });
});

describe('#17249 — un réveil qui ne peut pas partir, ou qui échoue, le dit', () => {
  const PTT_TOKEN = { id: 'ptt', type: 'pushtotalk', platform: 'ios', appVersion: '1.1.8', bundleId: 'me.meeshy.app', sessionId: 's-ok' };
  const prisma = {
    pushToken: { findMany: async () => [PTT_TOKEN], deleteMany: async () => ({ count: 0 }) },
    userSession: { findMany: async () => [{ id: 's-ok' }] },
    user: { findUnique: async () => ({ displayName: 'Deux', username: 'talkiedeux', systemLanguage: 'fr' }) },
    userPreferences: { findUnique: async () => null },
  };
  const depsWith = (io: object) =>
    talkieHandlerDeps({ prisma: prisma as never, io: io as never, socketToUser: new Map([[`sock-${FROM}`, FROM]]), connectedUsers: new Map([[FROM, { isAnonymous: false }]]) });
  const flush = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
  afterEach(() => { pushState.transports = { apns: true, fcm: true }; pushState.results = []; });

  it('APNs non configuré : le canal de réveil d’un jeton PushToTalk rend la cause, jamais pushtotalk', async () => {
    pushState.transports = { apns: false, fcm: true };
    const seen: Array<(userId: string) => Promise<unknown>> = [];
    judgeTalkie.mockImplementationOnce(async (deps: GateDeps) => {
      seen.push((deps as GateDeps & { wakeChannel: (userId: string) => Promise<unknown> }).wakeChannel);
      return { ok: true };
    });
    const { io } = fakeIo();
    const deps = depsWith(io);
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, deps);
    await socket.start({ toUserId: TO, codec: 'aac-adts' });

    expect(await seen[0](TO)).toEqual({ miss: 'apns-not-configured' });
    pushState.transports = { apns: true, fcm: true };
    expect(await seen[0](TO)).toBe('pushtotalk');
    deps.relay.dispose();
  });

  it('le refus journalisé porte la cause du réveil manqué', async () => {
    judgeTalkie.mockResolvedValueOnce({ ok: false, code: 'TALKIE_FALLBACK_VOICE', message: 'Envoie un message vocal', cause: 'not-connected', wakeMiss: 'apns-not-configured' } as never);
    const { io } = fakeIo();
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, depsWith(io));

    await socket.start({ toUserId: TO, codec: 'aac-adts' });

    expect(mockLogger.info).toHaveBeenCalledWith('[TALKIE_REFUSED]', { code: 'TALKIE_FALLBACK_VOICE', cause: 'not-connected', wakeMiss: 'apns-not-configured', fromUserId: FROM, toUserId: TO });
  });

  it('un réveil refusé par APNs laisse UNE ligne [TALKIE_WAKE_FAILED] qui nomme la cause', async () => {
    judgeTalkie.mockResolvedValueOnce({ ok: true, delivery: 'waking', channel: 'pushtotalk' } as never);
    pushState.results = [{ success: false, tokenId: 'ptt', error: 'BadDeviceToken' }];
    const { io } = fakeIo();
    const deps = depsWith(io);
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, deps);

    const ack = await socket.start({ toUserId: TO, codec: 'aac-adts' });
    await flush();

    const talkieId = (ack.data as { talkieId: string }).talkieId;
    const failures = mockLogger.warn.mock.calls.filter((call) => call[0] === '[TALKIE_WAKE_FAILED]');
    expect(failures).toEqual([['[TALKIE_WAKE_FAILED]', { talkieId, fromUserId: FROM, toUserId: TO, phase: 'live', cause: 'BadDeviceToken' }]]);
    deps.relay.dispose();
  });

  it('un réveil livré ne journalise aucun échec', async () => {
    judgeTalkie.mockResolvedValueOnce({ ok: true, delivery: 'waking', channel: 'pushtotalk' } as never);
    pushState.results = [{ success: true, tokenId: 'ptt' }];
    const { io } = fakeIo();
    const deps = depsWith(io);
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, deps);

    await socket.start({ toUserId: TO, codec: 'aac-adts' });
    await flush();

    expect(mockLogger.warn).not.toHaveBeenCalledWith('[TALKIE_WAKE_FAILED]', expect.anything());
    deps.relay.dispose();
  });
});

describe('#17142 — talkie:join et le réveil', () => {
  const joinSocket = (id: string) => {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    return {
      id,
      on: (event: string, listener: (...args: unknown[]) => void) => { handlers.set(event, listener); },
      emit: (event: string, payload: unknown) => handlers.get(event)?.(payload),
    };
  };
  const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

  it('la porte reçoit le canal de réveil du destinataire (wakeChannel)', async () => {
    const seen: unknown[] = [];
    judgeTalkie.mockImplementationOnce(async (deps: GateDeps) => { seen.push((deps as GateDeps & { wakeChannel?: unknown }).wakeChannel); return { ok: true }; });
    const { io } = fakeIo();
    const deps = depsFor(io, { [FROM]: { isAnonymous: false } });
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, deps);
    await socket.start({ toUserId: TO, codec: 'aac-adts' });

    expect(typeof seen[0]).toBe('function');
    deps.relay.dispose();
  });

  it('un invité ne rejoint rien ; un inscrit rejoint par le relais', async () => {
    const { io } = fakeIo();
    const deps = depsFor(io, { [TO]: { isAnonymous: false }, [FROM]: { isAnonymous: true } });
    const join = jest.spyOn(deps.relay, 'join');
    const guest = joinSocket(`sock-${FROM}`);
    const member = joinSocket(`sock-${TO}`);
    listenTalkie(guest, deps);
    listenTalkie(member, deps);

    guest.emit('talkie:join', { talkieId: 'a'.repeat(24) });
    member.emit('talkie:join', { talkieId: 'a'.repeat(24) });
    await flush();

    expect(join).toHaveBeenCalledTimes(1);
    expect(join).toHaveBeenCalledWith(`sock-${TO}`, TO, { talkieId: 'a'.repeat(24) });
  });

  it('une voix inconnue ici est relayée aux autres instances avec l’identité AUTHENTIFIÉE ; celles-ci la rejoignent', async () => {
    const relayed: unknown[] = [];
    const listeners = new Map<string, (payload: unknown) => void>();
    const { io } = fakeIo();
    const withAdapter = {
      ...io,
      serverSideEmit: (event: string, payload: unknown) => { relayed.push({ event, payload }); },
      on: (event: string, listener: (payload: unknown) => void) => { listeners.set(event, listener); },
    };
    const deps = depsFor(withAdapter, { [TO]: { isAnonymous: false } });
    const member = joinSocket(`sock-${TO}`);
    listenTalkie(member, deps);

    member.emit('talkie:join', { talkieId: 'a'.repeat(24), userId: FROM });
    await flush();

    expect(relayed).toEqual([{ event: 'talkie:join-relay', payload: { socketId: `sock-${TO}`, userId: TO, talkieId: 'a'.repeat(24) } }]);
    const join = jest.spyOn(deps.relay, 'join');
    listeners.get('talkie:join-relay')?.({ socketId: 'remote-sock', userId: TO, talkieId: 'b'.repeat(24) });
    listeners.get('talkie:join-relay')?.({ socketId: 'remote-sock', userId: 'pas-un-id', talkieId: 'b'.repeat(24) });
    expect(join).toHaveBeenCalledTimes(1);
    expect(join).toHaveBeenCalledWith('remote-sock', TO, { talkieId: 'b'.repeat(24) });
  });
});

describe('#18009 — talkie:heard : le destinataire accuse, la passerelle marque la session', () => {
  const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
  const emitSocket = (id: string) => {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    return {
      id,
      on: (event: string, listener: (...args: unknown[]) => void) => { handlers.set(event, listener); },
      emit: (event: string, payload: unknown) => handlers.get(event)?.(payload),
    };
  };
  const ioWithRecipientSockets = (sockets: unknown[]) => {
    const emissions: Array<{ room: string; event: string; payload: unknown }> = [];
    return {
      emissions,
      io: {
        to: (room: string) => ({ emit: (event: string, payload: unknown) => { emissions.push({ room, event, payload }); } }),
        in: () => ({ fetchSockets: async () => sockets }),
      },
    };
  };

  it('un inscrit accuse par son identité authentifiée ; un invité n’accuse rien', async () => {
    const { io } = ioWithRecipientSockets([{ handshake: { auth: { capabilities: ['talkie-heard'] } } }]);
    const deps = depsFor(io, { [TO]: { isAnonymous: false }, [FROM]: { isAnonymous: true } });
    const heard = jest.spyOn(deps.relay, 'heard');
    const member = emitSocket(`sock-${TO}`);
    const guest = emitSocket(`sock-${FROM}`);
    listenTalkie(member, deps);
    listenTalkie(guest, deps);

    member.emit('talkie:heard', { talkieId: 'a'.repeat(24) });
    guest.emit('talkie:heard', { talkieId: 'a'.repeat(24) });
    await flush();

    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith(TO, { talkieId: 'a'.repeat(24) });
    deps.relay.dispose();
  });

  it('un accusé d’une session inconnue ici est relayé aux autres instances avec l’identité AUTHENTIFIÉE ; celles-ci l’appliquent', async () => {
    const relayed: unknown[] = [];
    const listeners = new Map<string, (payload: unknown) => void>();
    const { io } = ioWithRecipientSockets([{ handshake: { auth: { capabilities: ['talkie-heard'] } } }]);
    const withAdapter = {
      ...io,
      serverSideEmit: (event: string, payload: unknown) => { relayed.push({ event, payload }); },
      on: (event: string, listener: (payload: unknown) => void) => { listeners.set(event, listener); },
    };
    const deps = depsFor(withAdapter, { [TO]: { isAnonymous: false } });
    const member = emitSocket(`sock-${TO}`);
    listenTalkie(member, deps);

    member.emit('talkie:heard', { talkieId: 'a'.repeat(24) });
    await flush();

    expect(relayed).toEqual([{ event: TALKIE_HEARD_RELAY, payload: { userId: TO, talkieId: 'a'.repeat(24) } }]);
    const heard = jest.spyOn(deps.relay, 'heard');
    listeners.get(TALKIE_HEARD_RELAY)?.({ userId: TO, talkieId: 'b'.repeat(24) });
    listeners.get(TALKIE_HEARD_RELAY)?.({ userId: 'pas-un-id', talkieId: 'b'.repeat(24) });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith(TO, { talkieId: 'b'.repeat(24) });
    deps.relay.dispose();
  });

  it('un accusé d’une session connue ici n’est pas relayé', async () => {
    const relayed: unknown[] = [];
    const { io } = ioWithRecipientSockets([{ handshake: { auth: { capabilities: ['talkie-heard'] } } }]);
    const withAdapter = {
      ...io,
      serverSideEmit: (event: string, payload: unknown) => { relayed.push({ event, payload }); },
      on: () => undefined,
    };
    const deps = depsFor(withAdapter, { [FROM]: { isAnonymous: false }, [TO]: { isAnonymous: false } });
    const sender = emitSocket(`sock-${FROM}`);
    const recipient = emitSocket(`sock-${TO}`);
    listenTalkie(sender, deps);
    listenTalkie(recipient, deps);
    const ack = await deps.relay.start(`sock-${FROM}`, FROM, { toUserId: TO, codec: 'aac-adts' });
    if (!ack.success) throw new Error(`refus ${ack.code}`);
    await deps.relay.chunk(`sock-${FROM}`, FROM, { talkieId: ack.data.talkieId, seq: 0, data: new Uint8Array(100) });
    recipient.emit('talkie:heard', { talkieId: ack.data.talkieId });
    await flush();

    expect(relayed).toEqual([]);
    deps.relay.dispose();
  });

  it('destinataire capable (capacité annoncée à la poignée de main) : sans accusé, le délai déclenche talkie:unheard', async () => {
    jest.useFakeTimers();
    try {
      const { io, emissions } = ioWithRecipientSockets([{ handshake: { auth: { capabilities: ['talkie-heard'] } } }]);
      const deps = depsFor(io, { [FROM]: { isAnonymous: false }, [TO]: { isAnonymous: false } });
      const ack = await deps.relay.start(`sock-${FROM}`, FROM, { toUserId: TO, codec: 'aac-adts' });
      if (!ack.success) throw new Error(`refus ${ack.code}`);
      await deps.relay.chunk(`sock-${FROM}`, FROM, { talkieId: ack.data.talkieId, seq: 0, data: new Uint8Array(100) });
      jest.advanceTimersByTime(2_000);

      expect(emissions.filter((e) => e.event === 'talkie:unheard').map((e) => e.room)).toEqual([`user:${FROM}`]);
      deps.relay.dispose();
    } finally {
      jest.useRealTimers();
    }
  });

  it('destinataire ancien (aucune capacité annoncée) : aucun unheard, jamais traité comme une socket morte', async () => {
    jest.useFakeTimers();
    try {
      const { io, emissions } = ioWithRecipientSockets([{ handshake: { auth: { token: 'jwt' } } }]);
      const deps = depsFor(io, { [FROM]: { isAnonymous: false }, [TO]: { isAnonymous: false } });
      const ack = await deps.relay.start(`sock-${FROM}`, FROM, { toUserId: TO, codec: 'aac-adts' });
      if (!ack.success) throw new Error(`refus ${ack.code}`);
      await deps.relay.chunk(`sock-${FROM}`, FROM, { talkieId: ack.data.talkieId, seq: 0, data: new Uint8Array(100) });
      jest.advanceTimersByTime(4_000);

      expect(emissions.filter((e) => e.event === 'talkie:unheard')).toEqual([]);
      deps.relay.dispose();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('#13949 — la voix scellée reste ÉTEINTE tant qu’aucun client ne la déchiffre', () => {
  const sealedStart = { toUserId: TO, codec: 'sealed-aac-adts', sealed: { keyId: 'q7Hk2-_xVb9LmN0pRsT4uW' } };
  afterEach(() => { delete process.env.TALKIE_SEALED_VOICE_ENABLED; });

  it.each([undefined, '', 'false', '1', 'TRUE'])('TALKIE_SEALED_VOICE_ENABLED=%p : une voix scellée est refusée sans être jugée', async (value) => {
    if (value !== undefined) process.env.TALKIE_SEALED_VOICE_ENABLED = value;
    const { io, emissions } = fakeIo();
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, depsFor(io, { [FROM]: { isAnonymous: false } }));

    expect(await socket.start(sealedStart)).toMatchObject({ success: false, code: 'TALKIE_INVALID' });
    expect(judgeTalkie).not.toHaveBeenCalled();
    expect(emissions).toEqual([]);
  });

  it('allumé explicitement (« true »), la voix scellée est jugée par la porte', async () => {
    process.env.TALKIE_SEALED_VOICE_ENABLED = 'true';
    const { io } = fakeIo();
    const deps = depsFor(io, { [FROM]: { isAnonymous: false } });
    const socket = fakeSocket(`sock-${FROM}`);
    listenTalkie(socket, deps);

    expect(await socket.start(sealedStart)).toMatchObject({ success: true });
    expect(judgeTalkie).toHaveBeenCalledTimes(1);
    deps.relay.dispose();
  });
});
