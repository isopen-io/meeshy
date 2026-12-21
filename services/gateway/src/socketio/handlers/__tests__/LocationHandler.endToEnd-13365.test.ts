/**
 * #13365 — la position en direct est une coordonnée EN CLAIR que le serveur lit
 * et relaie. Dans une conversation chiffrée de bout en bout, le serveur ne voit
 * jamais le clair (#9224) : un lieu en clair y est refusé, comme un message,
 * une pièce jointe ou un sticker en clair, sous le même code.
 *
 * Trois portes, une par chemin qui fait paraître une coordonnée :
 *   - DÉMARRER un partage — refusé avec `E2EE_PLAINTEXT_REFUSED` ;
 *   - une mise à jour d'une session INCONNUE (redémarrage, ou client qui n'a
 *     jamais démarré) — tue, sans rien relayer ;
 *   - le partage DÉJÀ en cours quand la conversation passe en bout en bout —
 *     éteint par la bascule, sur le même mécanisme que la clôture.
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
import { withLocalSockets, ALIVE_SOCKET_FIELDS } from './location-local-sockets';
import {
  E2EE_PLAINTEXT_REFUSED,
  E2EE_PLAINTEXT_LOCATION_REFUSAL_MESSAGE,
} from '../../../services/messaging/e2eePlaintextAdmission';
import { endLiveLocationsOnEndToEnd } from '../../../services/liveLocation/liveLocationCut';

const SHARER_SOCKET = 'socket-sharer';
const SHARER_ID = 'user-sharer-001';
const VIEWER_SOCKET = 'socket-viewer';
const VIEWER_ID = 'user-viewer-002';
const CONV_ID = '507f1f77bcf86cd799439011';
const NORMALIZED_CONV_ID = '507f1f77bcf86cd799439022';

const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const LYON = { latitude: 45.764, longitude: 4.8357 };

const row = (encryptionMode: string | null) => ({ isActive: true, closedAt: null, type: 'direct', encryptionMode });

function makeSocket(id: string): Socket {
  const toRoom = { emit: jest.fn() };
  return {
    id,
    ...ALIVE_SOCKET_FIELDS,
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

function makeHandler(conversationRow: unknown) {
  const io = makeIo();
  const prisma = {
    participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'participant-1' }) },
    conversation: { findUnique: jest.fn<any>().mockResolvedValue(conversationRow) },
    user: noBlocksUserSurface(),
  };
  const handler = new LocationHandler({
    io,
    prisma: prisma as any,
    connectedUsers: new Map<string, any>([
      [SHARER_ID, { id: SHARER_ID, isAnonymous: false, displayName: 'Alice' }],
      [VIEWER_ID, { id: VIEWER_ID, isAnonymous: false, displayName: 'Bob' }],
    ]),
    socketToUser: new Map<string, string>([
      [SHARER_SOCKET, SHARER_ID],
      [VIEWER_SOCKET, VIEWER_ID],
    ]),
    normalizeConversationId: jest.fn<any>(async (id: string) =>
      id === CONV_ID ? NORMALIZED_CONV_ID : id
    ),
  });
  return { handler, io, prisma };
}

const startShare = (handler: LocationHandler, socket: Socket, callback?: (response: any) => void) =>
  handler.handleLiveLocationStart(socket, { ...PARIS, conversationId: CONV_ID, durationMinutes: 30 }, callback as any);

const roomEmissions = (io: any, event: string) =>
  (io._room(ROOMS.conversation(NORMALIZED_CONV_ID))?.emit.mock.calls ?? []).filter(
    (call: unknown[]) => call[0] === event
  );

describe('LocationHandler — la conversation chiffrée de bout en bout (#13365)', () => {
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

  describe('location:live-start', () => {
    it('refuse le partage avec le code du clair refusé, sans rien diffuser', async () => {
      const ctx = makeHandler(row('e2ee'));
      handler = ctx.handler;
      const socket = makeSocket(SHARER_SOCKET);
      const callback = jest.fn();

      await startShare(handler, socket, callback);

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: E2EE_PLAINTEXT_LOCATION_REFUSAL_MESSAGE,
        code: E2EE_PLAINTEXT_REFUSED,
      });
      expect(socket.to).not.toHaveBeenCalled();
    });

    it('lit le mode quelle que soit sa casse — iOS écrit « E2EE »', async () => {
      const ctx = makeHandler(row('E2EE'));
      handler = ctx.handler;
      const callback = jest.fn();

      await startShare(handler, makeSocket(SHARER_SOCKET), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, code: E2EE_PLAINTEXT_REFUSED }));
    });

    it("n'ouvre AUCUNE session : rien à rejouer à un arrivant", async () => {
      const ctx = makeHandler(row('e2ee'));
      handler = ctx.handler;
      await startShare(handler, makeSocket(SHARER_SOCKET), jest.fn());

      const viewer = makeSocket(VIEWER_SOCKET);
      await handler.replayLiveLocationsTo(viewer, NORMALIZED_CONV_ID);

      expect(viewer.emit).not.toHaveBeenCalled();
    });

    it('le select demande le mode de chiffrement avec les colonnes de la clôture', async () => {
      const ctx = makeHandler(row(null));
      handler = ctx.handler;
      await startShare(handler, makeSocket(SHARER_SOCKET), jest.fn());

      expect(ctx.prisma.conversation.findUnique).toHaveBeenCalledWith({
        where: { id: NORMALIZED_CONV_ID },
        select: { isActive: true, closedAt: true, type: true, encryptionMode: true },
      });
    });

    it.each(['server', 'hybrid', null])('le chiffrement au repos (%s) laisse le partage démarrer', async (mode) => {
      const ctx = makeHandler(row(mode));
      handler = ctx.handler;
      const socket = makeSocket(SHARER_SOCKET);
      const callback = jest.fn();

      await startShare(handler, socket, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
      expect(socket.to).toHaveBeenCalledWith(ROOMS.conversation(NORMALIZED_CONV_ID));
    });
  });

  describe('location:live-update d’une session INCONNUE', () => {
    it('ne relaie aucune coordonnée dans une conversation de bout en bout', async () => {
      const ctx = makeHandler(row('e2ee'));
      handler = ctx.handler;
      const socket = makeSocket(SHARER_SOCKET);

      await handler.handleLiveLocationUpdate(socket, { ...LYON, conversationId: CONV_ID });

      expect(socket.to).not.toHaveBeenCalled();
    });

    it('relaie toujours dans une conversation que le serveur lit', async () => {
      const ctx = makeHandler(row('server'));
      handler = ctx.handler;
      const socket = makeSocket(SHARER_SOCKET);

      await handler.handleLiveLocationUpdate(socket, { ...LYON, conversationId: CONV_ID });

      expect(socket.to).toHaveBeenCalledWith(ROOMS.conversation(NORMALIZED_CONV_ID));
    });
  });

  describe('la bascule en bout en bout éteint le partage en cours', () => {
    it('diffuse location:live-stopped et tait les mises à jour d’après', async () => {
      const ctx = makeHandler(row(null));
      handler = ctx.handler;
      const socket = makeSocket(SHARER_SOCKET);
      await startShare(handler, socket, jest.fn());

      await endLiveLocationsOnEndToEnd({ conversationId: NORMALIZED_CONV_ID });
      (socket.to as jest.Mock).mockClear();
      await handler.handleLiveLocationUpdate(socket, { ...LYON, conversationId: CONV_ID });

      expect(roomEmissions(ctx.io, SERVER_EVENTS.LOCATION_LIVE_STOPPED)).toEqual([
        [
          SERVER_EVENTS.LOCATION_LIVE_STOPPED,
          expect.objectContaining({ conversationId: NORMALIZED_CONV_ID, userId: SHARER_ID }),
        ],
      ]);
      expect(socket.to).not.toHaveBeenCalled();
    });

    it('ne rejoue plus le partage éteint à un arrivant', async () => {
      const ctx = makeHandler(row(null));
      handler = ctx.handler;
      await startShare(handler, makeSocket(SHARER_SOCKET), jest.fn());

      await endLiveLocationsOnEndToEnd({ conversationId: NORMALIZED_CONV_ID });
      const viewer = makeSocket(VIEWER_SOCKET);
      await handler.replayLiveLocationsTo(viewer, NORMALIZED_CONV_ID);

      expect(viewer.emit).not.toHaveBeenCalled();
    });

    it('retourne le verdict RETENU d’une session inconnue et retire son épingle', async () => {
      const ctx = makeHandler(row('server'));
      handler = ctx.handler;
      const socket = makeSocket(SHARER_SOCKET);
      await handler.handleLiveLocationUpdate(socket, { ...LYON, conversationId: CONV_ID });
      ctx.prisma.conversation.findUnique.mockResolvedValue(row('e2ee'));

      await endLiveLocationsOnEndToEnd({ conversationId: NORMALIZED_CONV_ID });
      (socket.to as jest.Mock).mockClear();
      await handler.handleLiveLocationUpdate(socket, { ...LYON, conversationId: CONV_ID });

      expect(socket.to).not.toHaveBeenCalled();
      expect(roomEmissions(ctx.io, SERVER_EVENTS.LOCATION_LIVE_STOPPED)).toEqual([
        [
          SERVER_EVENTS.LOCATION_LIVE_STOPPED,
          expect.objectContaining({ conversationId: NORMALIZED_CONV_ID, userId: SHARER_ID }),
        ],
      ]);
    });

    it('sans sockets montées (aucun registre passé), rien ne s’éteint', async () => {
      const ctx = makeHandler(row(null));
      handler = ctx.handler;
      await startShare(handler, makeSocket(SHARER_SOCKET), jest.fn());

      await endLiveLocationsOnEndToEnd({ conversationId: NORMALIZED_CONV_ID }, null);

      expect(roomEmissions(ctx.io, SERVER_EVENTS.LOCATION_LIVE_STOPPED)).toEqual([]);
    });

    it('une session connue s’éteint au pas d’une minute si l’extinction s’est perdue', async () => {
      const ctx = makeHandler(row(null));
      handler = ctx.handler;
      const socket = makeSocket(SHARER_SOCKET);
      await startShare(handler, socket, jest.fn());
      ctx.prisma.conversation.findUnique.mockResolvedValue(row('e2ee'));
      jest.setSystemTime(Date.now() + 61_000);
      (socket.to as jest.Mock).mockClear();

      await handler.handleLiveLocationUpdate(socket, { ...LYON, conversationId: CONV_ID });

      expect(socket.to).not.toHaveBeenCalled();
      expect(roomEmissions(ctx.io, SERVER_EVENTS.LOCATION_LIVE_STOPPED)).toHaveLength(1);
    });
  });
});
