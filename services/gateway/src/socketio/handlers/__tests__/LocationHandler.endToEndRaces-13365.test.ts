/**
 * #13365 — les COURSES de la bascule en bout en bout, trouvées par l'audit
 * adversarial du lot. La loi d'admission refuse un fil e2ee ; ce qui reste à
 * prouver est qu'aucune lecture faite AVANT la bascule ne laisse passer un
 * point APRÈS elle :
 *
 *   1. un démarrage dont l'admission a lu `server`, et qui ouvre sa session
 *      après que la bascule a éteint le fil — il durerait jusqu'à huit heures ;
 *   2. un verdict de session inconnue calculé à cheval sur la bascule, retenu
 *      une minute comme admis ;
 *   3. une mise à jour d'une session connue dont le pas d'une minute enjambe la
 *      bascule — elle reposerait l'épingle que la bascule vient de retirer.
 *
 * @jest-environment node
 */
import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
import { describe, it, expect, afterEach, jest } from '@jest/globals';

const mockGetConnectedUser = jest.fn() as jest.Mock<any>;
jest.mock('../../utils/socket-helpers', () => ({
  getConnectedUser: (...args: unknown[]) => mockGetConnectedUser(...args),
}));
jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));
jest.mock('../../../utils/socket-rate-limiter.js', () => {
  const { limiterModuleDouble } = require('../../../__tests__/helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter.js'),
    probes: { allowed: async () => true },
  });
});

import { LocationHandler } from '../LocationHandler';
import { withLocalSockets } from './location-local-sockets';
import { endLiveLocationsOnEndToEnd } from '../../../services/liveLocation/liveLocationCut';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

const SHARER = 'user-sharer-001';
const CONV = '507f1f77bcf86cd799439022';
const row = (encryptionMode: string | null) => ({ isActive: true, closedAt: null, type: 'direct', encryptionMode });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}

function makeSocket(id: string) {
  const toRoom = { emit: jest.fn() };
  return { id, emit: jest.fn(), to: jest.fn<any>().mockReturnValue(toRoom), _toRoom: toRoom } as any;
}

function setup() {
  mockGetConnectedUser.mockImplementation((userId: string) => ({
    user: { id: userId, isAnonymous: false, displayName: 'Alice' }, realUserId: userId,
  }));
  const blockGate = deferred<{ blockedUserIds: string[] }>();
  let mode: string | null = 'server';
  const prisma = {
    participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'p1' }) },
    conversation: { findUnique: jest.fn<any>(async () => row(mode)) },
    user: withBlockRawRead({ findMany: async () => [], findUnique: jest.fn<any>(() => blockGate.promise) }),
  };
  const io = withLocalSockets({ to: jest.fn<any>(() => ({ emit: jest.fn() })) } as any);
  const handler = new LocationHandler({
    io, prisma: prisma as any,
    connectedUsers: new Map<string, any>([[SHARER, { id: SHARER, isAnonymous: false, displayName: 'Alice' }]]),
    socketToUser: new Map([['s1', SHARER]]),
    normalizeConversationId: async (id: string) => id,
    engagement: null,
  });
  return { handler, prisma, blockGate, setMode: (m: string | null) => { mode = m; } };
}

let h: LocationHandler | undefined;
afterEach(() => h?.dispose());

describe('une admission lue AVANT la bascule, une session ouverte APRÈS', () => {
  it('le démarrage est refusé : aucun point ne part dans le fil devenu e2ee', async () => {
    const ctx = setup();
    h = ctx.handler;
    const socket = makeSocket('s1');
    const ack = jest.fn();

    // 1. l'admission lit `server`, puis le démarrage attend la lecture du blocage
    const starting = h.handleLiveLocationStart(socket, { conversationId: CONV, latitude: 48.85, longitude: 2.35, durationMinutes: 480 } as any, ack);
    await new Promise(r => setImmediate(r));
    expect(ctx.prisma.conversation.findUnique).toHaveBeenCalledTimes(1);

    // 2. la route écrit e2ee et éteint le fil (rien encore à éteindre)
    ctx.setMode('e2ee');
    await endLiveLocationsOnEndToEnd({ conversationId: CONV });

    // 3. le démarrage reprend
    ctx.blockGate.resolve({ blockedUserIds: [] });
    await starting;
    expect(ack).toHaveBeenCalledWith(expect.objectContaining({ success: false, code: 'E2EE_PLAINTEXT_REFUSED' }));

    // 4. aucune coordonnée en clair ne doit partir
    socket.to.mockClear();
    await h.handleLiveLocationUpdate(socket, { conversationId: CONV, latitude: 45.76, longitude: 4.83 } as any);
    expect(socket.to).not.toHaveBeenCalledWith(ROOMS.conversation(CONV));
  });

  it('le verdict d’une session inconnue calculé à cheval sur la bascule n’est pas retenu comme admis', async () => {
    const ctx = setup();
    h = ctx.handler;
    const socket = makeSocket('s1');
    const updating = h.handleLiveLocationUpdate(socket, { conversationId: CONV, latitude: 1, longitude: 1 } as any);
    await new Promise(r => setImmediate(r));
    ctx.setMode('e2ee');
    await endLiveLocationsOnEndToEnd({ conversationId: CONV });
    ctx.blockGate.resolve({ blockedUserIds: [] });
    await updating;
    socket.to.mockClear();
    await h.handleLiveLocationUpdate(socket, { conversationId: CONV, latitude: 2, longitude: 2 } as any);
    expect(socket.to).not.toHaveBeenCalledWith(ROOMS.conversation(CONV));
  });
});

describe('une session connue dont le pas d’une minute enjambe la bascule', () => {
  it('aucun point ne part après le retrait diffusé', async () => {
    let clock = new Date('2026-12-13T10:00:00Z');
    mockGetConnectedUser.mockImplementation((userId: string) => ({
      user: { id: userId, isAnonymous: false, displayName: 'Alice' }, realUserId: userId,
    }));
    let gate: { promise: Promise<any>; resolve: (v: any) => void } | null = null;
    const prisma = {
      participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'p1' }) },
      conversation: { findUnique: jest.fn<any>(async () => row('server')) },
      user: withBlockRawRead({ findMany: async () => [], findUnique: jest.fn<any>(() => (gate ? gate.promise : Promise.resolve({ blockedUserIds: [] }))) }),
    };
    const io = withLocalSockets({ to: jest.fn<any>(() => ({ emit: jest.fn() })) } as any);
    h = new LocationHandler({
      io, prisma: prisma as any,
      connectedUsers: new Map<string, any>([[SHARER, { id: SHARER, isAnonymous: false, displayName: 'Alice' }]]),
      socketToUser: new Map([['s1', SHARER]]),
      normalizeConversationId: async (id: string) => id,
      engagement: null,
      now: () => clock,
    });
    const socket = makeSocket('s1');
    await h.handleLiveLocationStart(socket, { conversationId: CONV, latitude: 1, longitude: 1, durationMinutes: 480 } as any, jest.fn());
    clock = new Date(clock.getTime() + 61_000);
    gate = deferred<any>();
    socket.to.mockClear();
    const updating = h.handleLiveLocationUpdate(socket, { conversationId: CONV, latitude: 2, longitude: 2 } as any);
    await new Promise(r => setImmediate(r));
    await endLiveLocationsOnEndToEnd({ conversationId: CONV });
    gate.resolve({ blockedUserIds: [] });
    await updating;
    expect(socket.to).not.toHaveBeenCalledWith(ROOMS.conversation(CONV));
  });
});
