/**
 * UN INVITÉ DE LIEN QUI REVIENT RESTE PRÉSENT (#26558).
 *
 * Le départ d'une socket pose une garde : aucun événement encore en vol ne
 * rallume la personne. Un compte inscrit la lève en revenant ; l'invité ne la
 * levait pas, et ses battements se taisaient jusqu'au ménage périodique du
 * service. Un administrateur, seul à voir la présence d'un invité, le voyait
 * alors hors ligne alors qu'il était là.
 *
 * Ce qui se juge est ce que l'administrateur voit : la dernière diffusion, lue
 * par la règle partagée de présence.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { getUserPresenceStatus } from '@meeshy/shared/utils/user-presence';
import { StatusService } from '../../../services/StatusService';
import { AuthHandler } from '../AuthHandler';

const GUEST = '507f1f77bcf86cd799439011';
const PONG_MS = 25_000;
const MINUTE = 60_000;

type Seen = { readonly isOnline: boolean; readonly lastActiveAt: Date };

function world() {
  const row: { lastActiveAt: Date } = { lastActiveAt: new Date(0) };
  const writes: number[] = [];
  let seen: Seen = { isOnline: false, lastActiveAt: row.lastActiveAt };
  const write = async () => {
    row.lastActiveAt = new Date();
    writes.push(Date.now());
  };
  const announce = (_id: string, isOnline: boolean) => {
    seen = { isOnline, lastActiveAt: row.lastActiveAt };
  };
  const prisma = {
    participant: {
      findFirst: async () => ({ id: GUEST, conversationId: 'c-1', displayName: 'Invité', language: 'fr', shareLinkId: null, isActive: true, bannedAt: null, joinedAt: new Date(0) }),
      findMany: async () => [],
      update: write,
    },
    conversationShareLink: { findUnique: async () => null },
    callParticipant: { findMany: async () => [] },
  } as unknown as PrismaClient;
  const statusService = new StatusService(prisma);
  statusService.setPresenceCallback(announce);
  const handler = new AuthHandler({
    prisma,
    statusService,
    maintenanceService: {
      updateAnonymousOnlineStatus: async (id: string, isOnline: boolean) => {
        if (isOnline) await write();
        announce(id, isOnline);
      },
    } as never,
    callService: { leaveCall: async () => undefined } as never,
    connectedUsers: new Map(),
    socketToUser: new Map(),
    userSockets: new Map(),
  });
  const arrive = async (id: string) => {
    const socket = { id, handshake: { auth: { sessionToken: 'jeton' }, headers: {} }, emit: jest.fn(), join: async () => undefined, leave: jest.fn(), on: jest.fn(), connected: true, disconnect: jest.fn() } as never;
    await handler.handleTokenAuthentication(socket);
    return socket;
  };
  /** Les battements d'une socket pendant `ms`, et ce que l'administrateur voit à chacun. */
  const beat = async (socket: never, ms: number) => {
    const views: string[] = [];
    for (let elapsed = 0; elapsed < ms; elapsed += PONG_MS) {
      await jest.advanceTimersByTimeAsync(PONG_MS);
      handler.handleEnginePong(socket);
      await jest.advanceTimersByTimeAsync(0);
      views.push(getUserPresenceStatus(seen));
    }
    return views;
  };
  return { handler, statusService, arrive, beat, writes, seen: () => seen };
}

describe('la présence d’un invité de lien qui revient', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-26T10:00:00Z') });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  /** La coupure tombe moins d'une minute avant un ménage : la garde passe à travers et tient jusqu'au suivant. */
  it('reste en ligne chez un administrateur tant que sa socket bat, comme avant sa coupure', async () => {
    const { handler, statusService, arrive, beat } = world();
    const before = await beat(await arrive('s-1'), 4 * MINUTE);
    await handler.handleDisconnection({ id: 's-1' } as never);

    const after = await beat(await arrive('s-2'), 10 * MINUTE);

    expect([...new Set([...before, ...after])]).toEqual(['online']);
    statusService.shutdown();
  });

  it('n’écrit son activité qu’une fois par minute, avant comme après son retour', async () => {
    const { handler, statusService, arrive, beat, writes } = world();
    await beat(await arrive('s-1'), MINUTE);
    await handler.handleDisconnection({ id: 's-1' } as never);
    await arrive('s-2').then((socket) => beat(socket, 10 * MINUTE));

    expect(writes.length).toBeLessThanOrEqual(2 + 11);
    statusService.shutdown();
  });

  it('un battement encore en vol après son départ ne le rallume pas', async () => {
    const { handler, statusService, arrive, beat, seen } = world();
    await beat(await arrive('s-1'), MINUTE);
    await handler.handleDisconnection({ id: 's-1' } as never);
    const gone = seen();

    statusService.noteHeartbeat(GUEST, true);
    await statusService.updateLastSeen(GUEST, true);
    await jest.advanceTimersByTimeAsync(MINUTE - 1);

    expect(gone.isOnline).toBe(false);
    expect(seen()).toBe(gone);
    statusService.shutdown();
  });
});
