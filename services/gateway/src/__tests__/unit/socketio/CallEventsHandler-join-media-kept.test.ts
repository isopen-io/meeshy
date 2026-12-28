/**
 * CallEventsHandler — `call:participant-joined` relaie « je tiens encore ma connexion média » (#19792)
 *
 * Après une reconnexion du SOCKET seul, le client refait `call:join` : sans ce
 * marqueur, le pair ne distingue pas ce retour d'un rechargement et reconstruit
 * toute la RTCPeerConnection au lieu de relancer l'ICE. Le champ est déclaré par
 * le revenant, additif, et une valeur hors gabarit ne refuse jamais la jointure.
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

// ---------------------------------------------------------------------------
// Module-level mocks — must precede all imports
// ---------------------------------------------------------------------------

const mockJoinCall = jest.fn<any>();
const mockGenerateIceServers = jest.fn<any>().mockReturnValue([]);
const mockClearRingingTimeout = jest.fn<any>();

jest.mock('../../../services/CallService', () => {
  class CallAlreadyEndedError extends Error {
    readonly endReason: string;
    constructor(endReason: string) {
      super('CALL_ENDED: This call has already ended');
      this.name = 'CallAlreadyEndedError';
      this.endReason = endReason;
    }
  }
  return {
    CallService: jest.fn().mockImplementation(() => ({
      joinCall: mockJoinCall,
      generateIceServers: mockGenerateIceServers,
      clearRingingTimeout: mockClearRingingTimeout,
    })),
    CallAlreadyEndedError,
  };
});

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn(),
}));

jest.mock('../../../services/PushNotificationService', () => ({
  PushNotificationService: jest.fn(),
}));

const mockCheckRateLimit = jest.fn<any>().mockResolvedValue(true);
jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: mockCheckRateLimit },
    module: { checkSocketRateLimit: jest.fn().mockResolvedValue(true) },
  });
});

jest.mock('../../../utils/logger', () => ({
  logger: {
    info: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

// ---------------------------------------------------------------------------
// Imports after mocks
// ---------------------------------------------------------------------------

import { CallEventsHandler } from '../../../socketio/CallEventsHandler';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { socketJoinCallSchema } from '../../../validation/call-schemas';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { withLocalRooms } from '../../helpers/call-room-io';

const JOINER_ID = 'user-joiner-abc';
const PEER_ID = 'user-peer-xyz';
const CALL_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439012';
const JOINER_SOCKET = 'socket-joiner-new';
const PEER_SOCKET = 'socket-peer';

const socketOwners: Record<string, string> = {
  [JOINER_SOCKET]: JOINER_ID,
  [PEER_SOCKET]: PEER_ID,
};

function makeParticipant(userId: string) {
  return {
    id: `row-${userId}`,
    callSessionId: CALL_ID,
    participantId: userId,
    participant: { userId, displayName: userId, user: { username: userId, avatar: null } },
    role: 'participant',
    joinedAt: new Date(),
    leftAt: null,
    isAudioEnabled: true,
    isVideoEnabled: false,
  };
}

async function join(declaration: Record<string, unknown>, { rejoined = true }: { readonly rejoined?: boolean } = {}) {
  mockJoinCall.mockResolvedValue({
    rejoined,
    callSession: { id: CALL_ID, conversationId: CONV_ID, mode: 'audio', answeredAt: new Date(), participants: [makeParticipant(PEER_ID), makeParticipant(JOINER_ID)] },
    iceServers: [],
  });
  const sockets = [JOINER_SOCKET, PEER_SOCKET].map((id) => ({ id, leave: jest.fn<any>(), emit: jest.fn<any>() }));
  const [, peer] = sockets;
  const io = withLocalRooms({
    to: jest.fn<any>().mockReturnValue({ emit: jest.fn<any>() }),
    in: jest.fn<any>().mockReturnValue({ fetchSockets: jest.fn<any>().mockResolvedValue(sockets) }),
  });
  const handlers: Record<string, (...args: any[]) => any> = {};
  const socket = {
    id: JOINER_SOCKET,
    on: jest.fn((event: string, fn: (...args: any[]) => any) => { handlers[event] = fn; }),
    join: jest.fn<any>(),
    emit: jest.fn<any>(),
    to: jest.fn<any>().mockReturnValue({ emit: jest.fn<any>() }),
    data: {},
  };
  const prisma = {
    callSession: { findUnique: jest.fn<any>().mockResolvedValue({ conversationId: CONV_ID }) },
    participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: `row-${JOINER_ID}` }) },
  } as unknown as PrismaClient;
  new CallEventsHandler(prisma).setupCallEvents(socket as any, io as any, (socketId: string) => socketOwners[socketId]);
  const ack = jest.fn<any>();
  await handlers[CALL_EVENTS.JOIN]({ callId: CALL_ID, ...declaration }, ack);
  const announced = peer.emit.mock.calls.find(([event]) => event === CALL_EVENTS.PARTICIPANT_JOINED)?.[1] as Record<string, unknown> | undefined;
  return { ack, announced };
}

describe('CallEventsHandler — call:join relays a kept media connection (#19792)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('leaves the announced payload unchanged when the joiner declares nothing', async () => {
    const { announced } = await join({});

    expect(Object.keys(announced ?? {}).sort()).toEqual(['callId', 'iceServers', 'mode', 'participant']);
  });

  it.each([true, false])('relays mediaConnectionKept=%s to the peer', async (mediaConnectionKept) => {
    const { announced } = await join({ mediaConnectionKept });

    expect(announced).toMatchObject({ callId: CALL_ID, mediaConnectionKept });
  });

  it('never relays a kept connection over a NEW participant row: the peer already tore the old one down', async () => {
    const { announced } = await join({ mediaConnectionKept: true }, { rejoined: false });

    expect(announced).toBeDefined();
    expect(announced?.mediaConnectionKept).not.toBe(true);
  });

  it.each(['true', 1, null, { kept: true }])('ignores the off-shape value %j and still joins', async (mediaConnectionKept) => {
    const { ack, announced } = await join({ mediaConnectionKept });

    expect(ack).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(announced).toBeDefined();
    expect(announced).not.toHaveProperty('mediaConnectionKept');
  });
});

describe('socketJoinCallSchema — mediaConnectionKept (#19792)', () => {
  it('keeps a boolean declaration', () => {
    expect(socketJoinCallSchema.parse({ callId: CALL_ID, mediaConnectionKept: true }).mediaConnectionKept).toBe(true);
  });

  it('drops an off-shape declaration without refusing the join', () => {
    const parsed = socketJoinCallSchema.safeParse({ callId: CALL_ID, mediaConnectionKept: 'yes' });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.mediaConnectionKept).toBeUndefined();
  });
});
