/**
 * Une socket fermée PENDANT son admission n'est pas inscrite (#26458).
 *
 * Son `disconnect` est passé alors qu'aucune table ne la connaissait encore :
 * l'inscrire ensuite laisserait le compte « connecté » jusqu'au redémarrage, et
 * ses messages ne rejoindraient plus la file hors ligne.
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import jwt from 'jsonwebtoken';
import type { Socket } from 'socket.io';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { AuthHandler } from '../AuthHandler';
import { LIVE_SID, liveSession } from '../../../services/auth/__tests__/live-session-double';
import type { StatusService } from '../../../services/StatusService';
import type { SocketUser } from '../../utils/socket-helpers';

const USER_ID = 'aaaaaaaaaaaaaaaaaaaa0123';
const GUEST_ID = 'bbbbbbbbbbbbbbbbbbbb0123';
const CONVERSATION_ID = 'cccccccccccccccccccc0123';

type MortalSocket = Socket & { connected: boolean };

const socketWith = (auth: Record<string, string>): MortalSocket => ({
  id: 'socket-1',
  connected: true,
  handshake: { auth, headers: {} },
  data: {},
  emit: jest.fn(),
  join: jest.fn(),
  leave: jest.fn(),
  on: jest.fn(),
  disconnect: jest.fn(),
} as unknown as MortalSocket);

/** `during` tourne au milieu de la dernière lecture d'admission de la porte. */
const build = (during: () => Promise<void>) => {
  const connectedUsers = new Map<string, SocketUser>();
  const socketToUser = new Map<string, string>();
  const userSockets = new Map<string, Set<string>>();
  const updateUserOnlineStatus = jest.fn(async () => undefined);
  const updateAnonymousOnlineStatus = jest.fn(async () => undefined);
  const emitPresenceSnapshot = jest.fn(async () => undefined);

  const prisma = {
    user: {
      findUnique: jest.fn(async () => ({
        id: USER_ID,
        systemLanguage: 'fr',
        regionalLanguage: null,
        customDestinationLanguage: null,
        deviceLocale: null,
      })),
      update: jest.fn(async () => undefined),
    },
    participant: {
      findFirst: jest.fn(async () => {
        await during();
        return { id: GUEST_ID, isActive: true, displayName: 'Invité', language: 'fr', conversationId: CONVERSATION_ID };
      }),
      findUnique: jest.fn(async () => null),
      findMany: jest.fn(async () => {
        await during();
        return [{ conversationId: CONVERSATION_ID }];
      }),
    },
    userSession: { findFirst: jest.fn(async () => liveSession()) },
    callParticipant: { findMany: jest.fn(async () => []) },
  } as unknown as PrismaClient;

  const handler = new AuthHandler({
    prisma,
    statusService: {
      updateLastSeen: jest.fn(),
      noteHeartbeat: jest.fn(),
      markConnected: jest.fn(),
      markDisconnected: jest.fn(),
    } as unknown as StatusService,
    maintenanceService: { updateUserOnlineStatus, updateAnonymousOnlineStatus } as never,
    callService: { leaveCall: jest.fn(async () => undefined) } as never,
    connectedUsers,
    socketToUser,
    userSockets,
    emitPresenceSnapshot,
  });

  return {
    handler,
    connectedUsers,
    socketToUser,
    userSockets,
    updateUserOnlineStatus,
    updateAnonymousOnlineStatus,
    emitPresenceSnapshot,
  };
};

const DOORS = [
  ['inscrite', { token: 'jeton-valide' }, USER_ID],
  ['invitée', { sessionToken: 'session-invitee' }, GUEST_ID],
] as const;

describe('AuthHandler — une socket fermée pendant son admission n\'est pas inscrite (#26458)', () => {
  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret-key-for-unit-tests';
    jest.spyOn(jwt, 'verify').mockReturnValue({ sid: LIVE_SID, userId: USER_ID } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(DOORS)('porte %s : aucune table ne garde la socket morte', async (_label, auth, key) => {
    const socket = socketWith({ ...auth });
    const ctx = build(async () => {
      socket.connected = false;
      await ctx.handler.handleDisconnection(socket);
    });

    await ctx.handler.handleTokenAuthentication(socket);

    expect(ctx.connectedUsers.has(key)).toBe(false);
    expect(ctx.userSockets.has(key)).toBe(false);
    expect(ctx.socketToUser.size).toBe(0);
  });

  it.each(DOORS)('porte %s : ni présence écrite, ni rejeu lancé pour une socket morte', async (_label, auth, _key) => {
    const socket = socketWith({ ...auth });
    const ctx = build(async () => {
      socket.connected = false;
      await ctx.handler.handleDisconnection(socket);
    });

    await ctx.handler.handleTokenAuthentication(socket);

    expect(ctx.updateUserOnlineStatus).not.toHaveBeenCalled();
    expect(ctx.updateAnonymousOnlineStatus).not.toHaveBeenCalled();
    expect(ctx.emitPresenceSnapshot).not.toHaveBeenCalled();
  });

  it.each(DOORS)('porte %s : une socket vivante est inscrite et servie', async (_label, auth, key) => {
    const socket = socketWith({ ...auth });
    const ctx = build(async () => undefined);

    await ctx.handler.handleTokenAuthentication(socket);

    expect(ctx.connectedUsers.has(key)).toBe(true);
    expect(ctx.userSockets.get(key)).toEqual(new Set([socket.id]));
    expect(ctx.emitPresenceSnapshot).toHaveBeenCalledTimes(1);
  });
});
