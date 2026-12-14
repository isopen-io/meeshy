/**
 * #23812 — LE SOCLE de l'état en direct : le partage de position porte, en
 * option, l'ÉTAT DU TÉLÉPHONE de l'expéditeur (batterie, charge, réseau), pour
 * que la carte et les stickers vivants le montrent.
 *
 * Ce qui part est MINIMAL, et c'est le serveur qui le garantit : la batterie
 * par paliers de 5 %, jamais au pourcent, et aucune clé que le contrat ne nomme.
 * L'état est optionnel des deux côtés : un client qui ne l'envoie pas reste
 * servi comme avant, et un client qui ne le lit pas l'ignore (#9223).
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

const mockGetConnectedUser = jest.fn() as jest.Mock<any>;

jest.mock('../../utils/socket-helpers', () => ({
  getConnectedUser: (...args: unknown[]) => mockGetConnectedUser(...args),
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
  },
}));

jest.mock('../../../utils/socket-rate-limiter.js', () => {
  const { limiterModuleDouble } = require('../../../__tests__/helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter.js'),
    probes: { allowed: async () => true },
  });
});

import { LocationHandler } from '../LocationHandler';
import type { Socket } from 'socket.io';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { noBlocksUserSurface } from '../../__tests__/helpers/no-blocks';
import { withLocalSockets } from './location-local-sockets';
import { readLiveLocationSessions, writeLiveLocationSessions, toWireSession } from '../../liveLocationDeviceRegistry';

// ─── Factories ────────────────────────────────────────────────────────────────

const SHARER_SOCKET = 'socket-sharer';
const SHARER_ID = 'user-sharer-001';
const VIEWER_SOCKET = 'socket-viewer';
const VIEWER_ID = 'user-viewer-002';
const CONV_ID = '507f1f77bcf86cd799439011';
const NORMALIZED_CONV_ID = '507f1f77bcf86cd799439022';

const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const LYON = { latitude: 45.764, longitude: 4.8357 };

function makeSocket(id: string): Socket {
  const toRoom = { emit: jest.fn() };
  return {
    id,
    // `rooms` MANQUAIT au double (#16745) : le rattrapage revérifie
    // l'appartenance APRÈS son `await`, et la room EST l'autorisation mise en
    // cache de ce chemin. Un double qui ne sait pas dans quelles rooms il est
    // ne peut attester aucun rejeu. Socket.IO y met l'id du socket et chaque
    // room jointe ; le double aussi.
    rooms: new Set([id, ROOMS.conversation(NORMALIZED_CONV_ID)]),
    emit: jest.fn(),
    to: jest.fn<any>().mockReturnValue(toRoom),
    _toRoom: toRoom,
  } as unknown as Socket;
}

function makeIo() {
  const roomEmitters = new Map<string, { emit: jest.Mock }>();
  return withLocalSockets({
    to: jest.fn<any>((room: string) => {
      const existing = roomEmitters.get(room);
      if (existing) return existing;
      const created = { emit: jest.fn() };
      roomEmitters.set(room, created);
      return created;
    }),
    _room: (room: string) => roomEmitters.get(room),
  } as any);
}

// La conversation est OUVERTE par défaut : cette suite parle du cycle de vie
// du PARTAGE, pas de l'état du fil, qui a sa propre suite.
const makePrisma = () => ({
  participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'participant-1' }) },
  conversation: { findUnique: jest.fn<any>().mockResolvedValue({ isActive: true, closedAt: null }) },
  user: noBlocksUserSurface(),
});

function makeHandler() {
  const io = makeIo();
  const connectedUsers = new Map<string, any>([
    [SHARER_ID, { id: SHARER_ID, isAnonymous: false, displayName: 'Alice' }],
    [VIEWER_ID, { id: VIEWER_ID, isAnonymous: false, displayName: 'Bob' }],
  ]);
  const socketToUser = new Map<string, string>([
    [SHARER_SOCKET, SHARER_ID],
    [VIEWER_SOCKET, VIEWER_ID],
  ]);
  const handler = new LocationHandler({
    io,
    prisma: makePrisma() as any,
    connectedUsers,
    socketToUser,
    normalizeConversationId: jest.fn<any>(async (id: string) =>
      id === CONV_ID ? NORMALIZED_CONV_ID : id
    ),
  });
  return { handler, io, socketToUser };
}

const startShare = (
  handler: LocationHandler,
  socket: Socket,
  device?: unknown,
  callback?: (response: any) => void
) =>
  handler.handleLiveLocationStart(
    socket,
    { ...PARIS, conversationId: CONV_ID, durationMinutes: 60, ...(device === undefined ? {} : { device }) } as any,
    callback as any
  );

const sentBy = (socket: Socket, event: string) =>
  ((socket as any)._toRoom.emit.mock.calls as unknown[][]).filter(call => call[0] === event).map(call => call[1] as any);

describe('LocationHandler — l’état du téléphone voyage avec le partage (#23812)', () => {
  let handler: LocationHandler;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockGetConnectedUser.mockImplementation((userId: string) => ({
      user: { id: userId, isAnonymous: false, displayName: userId === SHARER_ID ? 'Alice' : 'Bob' },
      realUserId: userId,
    }));
  });

  afterEach(() => {
    handler?.dispose();
    jest.useRealTimers();
  });

  it('le démarrage diffuse l’état, la batterie arrondie au palier de 5 %', async () => {
    const ctx = makeHandler();
    handler = ctx.handler;
    const socket = makeSocket(SHARER_SOCKET);
    const callback = jest.fn();

    await startShare(handler, socket, { battery: 87, charging: true, network: 'wifi' }, callback);

    const expected = { battery: 85, charging: true, network: 'wifi' };
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true, data: expect.objectContaining({ device: expected }) }));
    expect(sentBy(socket, SERVER_EVENTS.LOCATION_LIVE_STARTED)).toEqual([expect.objectContaining({ device: expected })]);
  });

  it('aucune clé hors contrat ne part : le serveur ne relaie que ce qu’il nomme', async () => {
    const ctx = makeHandler();
    handler = ctx.handler;
    const socket = makeSocket(SHARER_SOCKET);

    await startShare(handler, socket, { battery: 50, imei: '356938035643809', carrier: 'Orange' });

    expect(sentBy(socket, SERVER_EVENTS.LOCATION_LIVE_STARTED)[0].device).toEqual({ battery: 50 });
  });

  it('un client qui n’envoie aucun état reste servi comme avant, sans clé `device`', async () => {
    const ctx = makeHandler();
    handler = ctx.handler;
    const socket = makeSocket(SHARER_SOCKET);

    await startShare(handler, socket);

    const [started] = sentBy(socket, SERVER_EVENTS.LOCATION_LIVE_STARTED);
    expect(started).toBeDefined();
    expect('device' in started && started.device !== undefined).toBe(false);
  });

  it.each([
    ['une batterie hors bornes', { battery: 140 }],
    ['un réseau inconnu', { network: '5g-ultra' }],
    ['une charge qui n’est pas un booléen', { charging: 'yes' }],
  ])('refuse %s, sans rien diffuser', async (_label, device) => {
    const ctx = makeHandler();
    handler = ctx.handler;
    const socket = makeSocket(SHARER_SOCKET);
    const callback = jest.fn();

    await startShare(handler, socket, device, callback);

    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    expect(socket.to).not.toHaveBeenCalled();
  });

  it('une mise à jour porte le NOUVEL état, et celle qui n’en porte pas garde le dernier connu', async () => {
    const ctx = makeHandler();
    handler = ctx.handler;
    const socket = makeSocket(SHARER_SOCKET);
    await startShare(handler, socket, { battery: 80, network: 'wifi' });

    await handler.handleLiveLocationUpdate(socket, { ...LYON, conversationId: CONV_ID, device: { battery: 62, network: 'cellular' } } as any);
    await handler.handleLiveLocationUpdate(socket, { ...PARIS, conversationId: CONV_ID } as any);

    expect(sentBy(socket, SERVER_EVENTS.LOCATION_LIVE_UPDATED).map(event => event.device)).toEqual([
      { battery: 60, network: 'cellular' },
      { battery: 60, network: 'cellular' },
    ]);
  });

  it('le rattrapage d’un arrivant rejoue le DERNIER état connu', async () => {
    const ctx = makeHandler();
    handler = ctx.handler;
    const socket = makeSocket(SHARER_SOCKET);
    await startShare(handler, socket, { battery: 80, charging: false });
    await handler.handleLiveLocationUpdate(socket, { ...LYON, conversationId: CONV_ID, device: { battery: 41, charging: true } } as any);

    const viewer = makeSocket(VIEWER_SOCKET);
    await handler.replayLiveLocationsTo(viewer, NORMALIZED_CONV_ID);

    expect(viewer.emit).toHaveBeenCalledWith(
      SERVER_EVENTS.LOCATION_LIVE_STARTED,
      expect.objectContaining({ device: { battery: 40, charging: true } })
    );
  });

  describe('le sac de la socket, qui traverse la grappe', () => {
    const session = {
      conversationId: NORMALIZED_CONV_ID,
      userId: SHARER_ID,
      username: 'Alice',
      latitude: 1,
      longitude: 2,
      durationMinutes: 30,
      startedAt: new Date('2026-12-14T08:00:00Z'),
      expiresAt: new Date('2026-12-14T08:30:00Z'),
    };

    it('porte l’état du partage', () => {
      expect(toWireSession({ ...session, device: { battery: 55, network: 'offline' } }).device).toEqual({ battery: 55, network: 'offline' });
    });

    it('relu d’un autre nœud, un état hors contrat est rejugé : arrondi, ou jeté', () => {
      const carrier = { id: 'remote', data: {} as unknown };
      const wire = toWireSession(session);
      writeLiveLocationSessions(carrier, [
        { ...wire, device: { battery: 33, imei: 'x' } },
        { ...wire, userId: 'other-user', device: { battery: 900 } },
      ] as any);

      expect(readLiveLocationSessions(carrier).map(entry => entry.device)).toEqual([{ battery: 35 }, undefined]);
    });
  });
});
