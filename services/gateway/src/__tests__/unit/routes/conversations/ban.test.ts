/**
 * Unit tests for conversations ban/unban routes (ban.ts)
 * Tests PATCH /conversations/:id/participants/:userId/ban,
 * PATCH /conversations/:id/participants/:userId/unban.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

const mockResolveConversationId = jest.fn<any>().mockResolvedValue('conv-resolved-id');
const mockInvalidateParticipantLookup = jest.fn();

jest.mock('../../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: any[]) => mockResolveConversationId(...args),
}));

jest.mock('../../../../utils/participant-lookup-cache', () => ({
  invalidateParticipantLookup: (...args: any[]) => mockInvalidateParticipantLookup(...args),
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { registerBanRoutes } from '../../../../routes/conversations/ban';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = '507f1f77bcf86cd799439011';
const TARGET_ID = '507f1f77bcf86cd799439022';
const CONV_ID = '507f1f77bcf86cd799439033';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makePreValidationAuth(authenticated: boolean, platformRole: string = 'USER') {
  return async (req: FastifyRequest) => {
    if (authenticated) {
      (req as any).authContext = {
        isAuthenticated: true,
        userId: USER_ID,
        registeredUser: { id: USER_ID, role: platformRole },
      };
    } else {
      (req as any).authContext = { isAuthenticated: false, userId: null };
    }
  };
}

function makePrisma(opts: {
  currentRole?: string;
  targetRole?: string;
  targetBannedAt?: Date | null;
  currentExists?: boolean;
  targetExists?: boolean;
} = {}) {
  const {
    currentRole = 'admin',
    targetRole = 'member',
    targetBannedAt = null,
    currentExists = true,
    targetExists = true,
  } = opts;

  return {
    // #23654 — la levée relit la conversation APRÈS l'écriture (clôture concurrente).
    conversation: { findUnique: jest.fn<any>(async () => ({ isActive: true, deletedAt: null })) },
    participant: {
      findFirst: jest.fn<any>()
        .mockResolvedValueOnce(
          currentExists
            ? { id: 'part-curr', role: currentRole }
            : null
        )
        .mockResolvedValueOnce(
          targetExists
            ? { id: 'part-tgt', userId: TARGET_ID, role: targetRole, bannedAt: targetBannedAt, displayName: 'Bob' }
            : null
        ),
      update: jest.fn<any>().mockResolvedValue({}),
      // Membres actifs APRÈS l'écriture : ils nomment les rooms personnelles de
      // la diffusion et portent l'effectif absolu du payload.
      findMany: jest.fn<any>().mockResolvedValue([
        { id: 'part-curr', userId: 'user-curr' },
        { id: 'part-anon', userId: null },
      ]),
    },
  };
}

/**
 * Records the socket side effects of a membership transition IN ORDER.
 *
 * Ordering matters both ways and is the whole contract: ban must broadcast
 * BEFORE evicting the target's sockets (else the banned user never learns they
 * were banned), and unban must re-join them BEFORE broadcasting (else the
 * unbanned user — evicted at ban time — never learns they were unbanned).
 * A mock that only counts calls cannot express that, which is why the previous
 * `withSocket` mock (assert-nothing, `mockReturnThis`) let the missing re-join
 * survive.
 */
function makeSocketRecorder() {
  const order: string[] = [];
  const emits: { room: string; rooms: string[]; event: string; payload: any }[] = [];
  const leftRooms: string[] = [];

  // `.to()` CHAÎNE, comme le vrai : `emitToConversationParticipants` écrit
  // `io.to(fil).to(perso1).to(perso2).emit(...)` pour ne livrer qu'une copie par
  // socket. `room` retenu ci-dessous reste la PREMIÈRE room de la chaîne (le
  // fil), et `rooms` porte la chaîne entière.
  const chain = (rooms: string[]): any => ({
    to: (room: string) => chain([...rooms, room]), except: () => chain(rooms),
    emit: (event: string, payload: any) => {
      order.push(`emit:${event}`);
      emits.push({ room: rooms[0], rooms, event, payload });
    },
  });

  const io = {
    to: (room: string) => chain([room]),
    in: (_room: string) => ({
      fetchSockets: async () => [
        {
          leave: (room: string) => {
            order.push(`leave:${room}`);
            leftRooms.push(room);
          },
        },
      ],
    }),
  };

  const joinUserToConversationRoom = jest.fn<any>(async (_userId: string, conversationId: string) => {
    order.push(`join:conversation:${conversationId}`);
  });

  const manager = {
    getIO: () => io,
    invalidateParticipantCache: jest.fn(),
    joinUserToConversationRoom,
  };

  return { order, emits, leftRooms, joinUserToConversationRoom, manager };
}

type SocketRecorder = ReturnType<typeof makeSocketRecorder>;

async function buildApp(opts: {
  authenticated?: boolean;
  prisma?: any;
  socket?: SocketRecorder;
  platformRole?: string;
} = {}): Promise<FastifyInstance> {
  const { authenticated = true, prisma = makePrisma(), socket, platformRole = 'USER' } = opts;

  const app = Fastify({ logger: false });
  const requiredAuth = makePreValidationAuth(authenticated, platformRole);

  if (socket) {
    app.decorate('socketIOHandler', { getManager: jest.fn(() => socket.manager) });
  } else {
    app.decorate('socketIOHandler', null as any);
  }

  registerBanRoutes(app, prisma as any, jest.fn(), requiredAuth);
  await app.ready();
  return app;
}

// ─── PATCH /conversations/:id/participants/:userId/ban ────────────────────────

describe('PATCH ban — current user not in conversation', () => {
  it('returns 404 when caller is not a participant', async () => {
    const app = await buildApp({ prisma: makePrisma({ currentExists: false }) });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`, payload: {} });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('PATCH ban — target not found', () => {
  it('returns 404 when target participant does not exist', async () => {
    const app = await buildApp({ prisma: makePrisma({ targetExists: false }) });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`, payload: {} });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('PATCH ban — already banned', () => {
  it('returns 400 when target is already banned', async () => {
    const app = await buildApp({ prisma: makePrisma({ targetBannedAt: new Date() }) });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`, payload: {} });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

describe('PATCH ban — insufficient rank', () => {
  it('returns 403 when caller rank is not higher than target', async () => {
    const app = await buildApp({ prisma: makePrisma({ currentRole: 'member', targetRole: 'member' }) });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`, payload: {} });
    expect(res.statusCode).toBe(403);
    await app.close();
  });
});

describe('PATCH ban — success', () => {
  it('returns 200 when admin bans a member', async () => {
    const app = await buildApp({ prisma: makePrisma({ currentRole: 'admin', targetRole: 'member' }) });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    await app.close();
  });
});

describe('PATCH ban — success with socket events', () => {
  it('returns 200 and emits ban event', async () => {
    const socket = makeSocketRecorder();
    const app = await buildApp({ prisma: makePrisma(), socket });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(socket.emits.map(e => e.event)).toContain('conversation:participant-banned');
    await app.close();
  });

  it('evicts the banned user sockets from the conversation room AFTER broadcasting', async () => {
    const socket = makeSocketRecorder();
    const app = await buildApp({ prisma: makePrisma(), socket });
    await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`, payload: {} });

    // La room du fil ouvert ET celle du fil refermé (#26256) : banni, on ne voit plus qui épie.
    expect(socket.leftRooms).toEqual(['conversation:conv-resolved-id', 'conversation-closed:conv-resolved-id']);
    // Deux chaînes (#10205) : l'effectif aux comptes restants, la copie sans effectif au fil.
    expect(socket.order).toEqual([
      'emit:conversation:participant-banned',
      'emit:conversation:participant-banned',
      'leave:conversation:conv-resolved-id',
      'leave:conversation-closed:conv-resolved-id',
    ]);
    await app.close();
  });
});

describe('PATCH ban — participant lookup cache invalidation', () => {
  it('invalidates the cached participant lookup for the banned target', async () => {
    mockInvalidateParticipantLookup.mockClear();
    const app = await buildApp({ prisma: makePrisma() });
    await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`, payload: {} });
    expect(mockInvalidateParticipantLookup).toHaveBeenCalledWith('part-tgt', 'conv-resolved-id');
    await app.close();
  });
});

// ─── PATCH /conversations/:id/participants/:userId/unban ──────────────────────

describe('PATCH unban — current user not in conversation', () => {
  it('returns 404 when caller is not a participant', async () => {
    const prisma = {
      participant: {
        findFirst: jest.fn<any>().mockResolvedValue(null),
        update: jest.fn<any>().mockResolvedValue({}),
      },
    };
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`, payload: {} });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('PATCH unban — insufficient rank', () => {
  it('returns 403 when caller is not admin or creator', async () => {
    const prisma = {
      participant: {
        findFirst: jest.fn<any>()
          .mockResolvedValueOnce({ id: 'part-curr', role: 'member' })
          .mockResolvedValueOnce({ id: 'part-tgt', userId: TARGET_ID , bannedAt: new Date('2026-08-01T00:00:00.000Z') }),
        update: jest.fn<any>().mockResolvedValue({}),
      },
    };
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`, payload: {} });
    expect(res.statusCode).toBe(403);
    await app.close();
  });
});

describe('PATCH unban — target not banned', () => {
  it('returns 404 when target has no bannedAt', async () => {
    const prisma = {
      participant: {
        findFirst: jest.fn<any>()
          .mockResolvedValueOnce({ id: 'part-curr', role: 'admin' })
          .mockResolvedValueOnce(null), // no banned participant found
        update: jest.fn<any>().mockResolvedValue({}),
      },
    };
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`, payload: {} });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

function makeUnbanPrisma() {
  return {
    // #23654 — la levée relit la conversation APRÈS l'écriture (clôture concurrente).
    conversation: { findUnique: jest.fn<any>(async () => ({ isActive: true, deletedAt: null })) },
    participant: {
      findFirst: jest.fn<any>()
        .mockResolvedValueOnce({ id: 'part-curr', role: 'admin' })
        .mockResolvedValueOnce({ id: 'part-tgt', userId: TARGET_ID , bannedAt: new Date('2026-08-01T00:00:00.000Z') }),
      update: jest.fn<any>().mockResolvedValue({}),
      // Membres actifs APRÈS la levée : la cible réintégrée en fait partie,
      // c'est ce qui lui vaut d'être adressée sur sa room personnelle.
      findMany: jest.fn<any>().mockResolvedValue([
        { id: 'part-curr', userId: 'user-curr' },
        { id: 'part-tgt', userId: TARGET_ID },
      ]),
    },
  };
}

describe('PATCH unban — success', () => {
  it('returns 200 when admin unbans a participant', async () => {
    const app = await buildApp({ prisma: makeUnbanPrisma() });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    await app.close();
  });
});

describe('PATCH unban — the reason membership is withheld is served (#23621)', () => {
  it('a closed conversation: 200, membershipRestored false, the cause and no room re-join', async () => {
    const bannedAt = new Date('2026-08-01T00:00:00.000Z');
    const prisma = makeUnbanPrisma();
    prisma.participant.findFirst = jest.fn<any>()
      .mockResolvedValueOnce({ id: 'part-curr', role: 'admin', conversation: { communityId: null, type: 'group', isActive: false, deletedAt: null, encryptionMode: null, encryptionEnabledAt: null } })
      .mockResolvedValueOnce({ id: 'part-tgt', userId: TARGET_ID, bannedAt, leftAt: bannedAt });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({
      participantId: 'part-tgt',
      userId: TARGET_ID,
      membershipRestored: false,
      membershipWithheld: { code: 'CONVERSATION_CLOSED', message: expect.any(String) },
    });
    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'part-tgt' }, data: { bannedAt: null } });
    await app.close();
  });

  it('an open conversation: membershipRestored true and no cause', async () => {
    const app = await buildApp({ prisma: makeUnbanPrisma() });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`, payload: {} });
    expect(res.json().data).toEqual({ participantId: 'part-tgt', userId: TARGET_ID, membershipRestored: true });
    await app.close();
  });
});

describe('PATCH unban — the returned row is seen again by the next delta (#26643)', () => {
  const unban = async (prisma: any) => {
    prisma.conversation.updateMany = jest.fn<any>().mockResolvedValue({ count: 1 });
    const app = await buildApp({ prisma });
    await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`, payload: {} });
    await app.close();
    return prisma.conversation.updateMany;
  };

  it('moves the conversation watermark once membership is given back', async () => {
    const updateMany = await unban(makeUnbanPrisma());
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'conv-resolved-id' }, data: { updatedAt: expect.any(Date) } });
  });

  it('leaves it alone when only the ban is lifted', async () => {
    const prisma = makeUnbanPrisma();
    prisma.participant.findFirst = jest.fn<any>()
      .mockResolvedValueOnce({ id: 'part-curr', role: 'admin' })
      .mockResolvedValueOnce({ id: 'part-tgt', userId: TARGET_ID, bannedAt: new Date('2026-08-01T00:00:00.000Z'), leftAt: new Date('2026-07-01T00:00:00.000Z') });
    expect(await unban(prisma)).not.toHaveBeenCalled();
  });
});

describe('PATCH unban — restores live room membership', () => {
  it('re-joins the unbanned user connected sockets to the conversation room', async () => {
    const socket = makeSocketRecorder();
    const app = await buildApp({ prisma: makeUnbanPrisma(), socket });
    await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`, payload: {} });

    // The exact inverse of the ban eviction. Without it the unbanned user stays
    // outside `conversation:<id>` until a reconnect: no live message:new, and —
    // because the delivery queue skips anyone `connectedUsers` reports online —
    // no offline replay either, so messages sent meanwhile are lost to them.
    expect(socket.joinUserToConversationRoom).toHaveBeenCalledWith(TARGET_ID, 'conv-resolved-id');
    await app.close();
  });

  it('re-joins BEFORE broadcasting so the unbanned user receives their own unban event', async () => {
    const socket = makeSocketRecorder();
    const app = await buildApp({ prisma: makeUnbanPrisma(), socket });
    await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`, payload: {} });

    // `conversation:participant-unbanned` is broadcast to the conversation room
    // only — the one room the ban evicted the target from. Emitting before the
    // re-join means the person being unbanned is the single participant who
    // never hears about it.
    expect(socket.order).toEqual([
      'join:conversation:conv-resolved-id',
      'emit:conversation:participant-unbanned',
      'emit:conversation:participant-unbanned',
    ]);
    await app.close();
  });

  it('still broadcasts the unban when the room re-join fails', async () => {
    const socket = makeSocketRecorder();
    socket.joinUserToConversationRoom.mockRejectedValueOnce(new Error('adapter down'));
    const app = await buildApp({ prisma: makeUnbanPrisma(), socket });
    const res = await app.inject({ method: 'PATCH', url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`, payload: {} });

    expect(res.statusCode).toBe(200);
    expect([...new Set(socket.emits.map(e => e.event))]).toEqual(['conversation:participant-unbanned']);
    await app.close();
  });
});

/**
 * **Le rang du participant décide quelle que soit sa casse** (issue #4008).
 *
 * `ROLE_LEVELS`, local à ce fichier, est une COPIE de
 * `MEMBER_ROLE_HIERARCHY` (`@meeshy/shared/types/role-types`) — clés en
 * minuscules, indexation directe, `?? 0` en repli. Sur une ligne écrite
 * `CREATOR` — la casse que l'ancien `InitService` posait pour le salon global —
 * l'indexation rend `undefined`, le repli vaut **0**, et le créateur devient le
 * rang le plus BAS de la conversation : n'importe quel admin peut le bannir.
 *
 * > Un repli « fail-closed » sur un rang INCONNU protège l'appelant, jamais la
 * > CIBLE. Le même `?? 0` qui refuse un pouvoir à qui n'en a pas retire toute
 * > protection à qui en a le plus.
 */
describe('PATCH ban — le créateur reste protégé quelle que soit la casse (#4008)', () => {
  it('refuse à un admin de bannir un créateur dont la ligne est écrite CREATOR', async () => {
    const app = await buildApp({ prisma: makePrisma({ currentRole: 'admin', targetRole: 'CREATOR' }) });

    const res = await app.inject({
      method: 'PATCH',
      url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`,
      payload: {},
    });

    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it('laisse un créateur écrit CREATOR bannir un membre', async () => {
    const app = await buildApp({ prisma: makePrisma({ currentRole: 'CREATOR', targetRole: 'member' }) });

    const res = await app.inject({
      method: 'PATCH',
      url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`,
      payload: {},
    });

    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('laisse débannir un admin dont la ligne est écrite ADMIN', async () => {
    const prisma = makePrisma({ currentRole: 'ADMIN' });
    prisma.participant.findFirst = jest.fn<any>()
      .mockResolvedValueOnce({ id: 'part-curr', role: 'ADMIN' })
      .mockResolvedValueOnce({ id: 'part-tgt', userId: TARGET_ID, role: 'member', bannedAt: new Date(), leftAt: null });
    const app = await buildApp({ prisma });

    const res = await app.inject({
      method: 'PATCH',
      url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`,
      payload: {},
    });

    expect(res.statusCode).not.toBe(403);
    await app.close();
  });
});

/**
 * **Un administrateur de la PLATEFORME agit avec les droits du créateur**
 * (issue #3941, décision porteur du 2026-08-27 en tranchant #3892).
 *
 * Bannir et débannir ne consultaient que le rang de conversation. Un `ADMIN`
 * de la plateforme, membre du fil, n'y pouvait rien — alors qu'il retire déjà
 * un participant et change déjà un rang deux routes plus loin.
 *
 * **La décision porte sur ce que l'acteur peut FAIRE, pas sur ce qui le
 * protège.** « Agir AVEC les droits du créateur » place l'administrateur AU
 * NIVEAU du créateur, jamais au-dessus : la règle du rang strictement
 * supérieur continue donc de les départager, et aucun des deux ne bannit
 * l'autre. Le côté CIBLE reste inchangé — un administrateur de plateforme
 * n'hérite d'aucune protection supplémentaire dans une conversation dont il
 * n'est pas l'hôte, ce qui reste le comportement d'avant ce lot.
 */
describe('Bannir — l’autorité de plateforme (#3941)', () => {
  it.each(['ADMIN', 'MODERATOR'])('laisse un %s de la plateforme, simple membre, bannir un membre (#11217)', async (platformRole) => {
    const app = await buildApp({
      prisma: makePrisma({ currentRole: 'member', targetRole: 'member' }),
      platformRole,
    });

    const res = await app.inject({
      method: 'PATCH',
      url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`,
      payload: {},
    });

    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('ne laisse PAS un ADMIN de la plateforme bannir le créateur — au niveau du créateur, jamais au-dessus', async () => {
    const app = await buildApp({
      prisma: makePrisma({ currentRole: 'member', targetRole: 'creator' }),
      platformRole: 'ADMIN',
    });

    const res = await app.inject({
      method: 'PATCH',
      url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`,
      payload: {},
    });

    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it.each(['AUDIT', 'ANALYST'])('un %s de la plateforme reste un participant ordinaire', async (platformRole) => {
    const app = await buildApp({
      prisma: makePrisma({ currentRole: 'member', targetRole: 'member' }),
      platformRole,
    });

    const res = await app.inject({
      method: 'PATCH',
      url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`,
      payload: {},
    });

    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it('laisse un BIGBOSS de la plateforme, simple membre, débannir', async () => {
    const prisma = makePrisma();
    prisma.participant.findFirst = jest.fn<any>()
      .mockResolvedValueOnce({ id: 'part-curr', role: 'member' })
      .mockResolvedValueOnce({ id: 'part-tgt', userId: TARGET_ID, role: 'member', bannedAt: new Date(), leftAt: null });
    const app = await buildApp({ prisma, platformRole: 'BIGBOSS' });

    const res = await app.inject({
      method: 'PATCH',
      url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/unban`,
      payload: {},
    });

    expect(res.statusCode).not.toBe(403);
    await app.close();
  });
});

/**
 * **Le rôle de PLATEFORME ne protège pas sa cible** — décision porteur du
 * 2026-08-28, en tranchant la première des deux questions laissées ouvertes par
 * #3941.
 *
 * #3941 a donné à un `ADMIN`/`BIGBOSS` de la plateforme les droits du créateur
 * dans toute conversation dont il est membre. La décision porte sur ce qu'il
 * peut **faire** — elle ne lui accorde aucune protection supplémentaire. Un
 * créateur reste donc maître de son fil : il peut en bannir un `BIGBOSS`.
 *
 * > C'est le comportement d'avant #3941, mais il cessait d'être un accident le
 * > jour où le rôle de plateforme est entré dans la décision d'à côté. Une
 * > asymétrie assumée doit avoir son témoin, sinon le prochain lot qui fera
 * > passer la CIBLE par la même loi que l'ACTEUR la refermera sans le voir — et
 * > personne ne saura qu'elle était voulue.
 */
describe('Bannir — le rôle de plateforme de la CIBLE ne la protège pas (#3941)', () => {
  it('un créateur bannit un BIGBOSS de son propre fil', async () => {
    const prisma = makePrisma();
    prisma.participant.findFirst = jest.fn<any>()
      .mockResolvedValueOnce({ id: 'part-curr', role: 'creator' })
      .mockResolvedValueOnce({
        id: 'part-tgt',
        userId: TARGET_ID,
        role: 'member',
        bannedAt: null,
        displayName: 'Boss',
        // Le rang de plateforme de la cible est là, et il ne change RIEN :
        // la comparaison ne consulte que le rang de CONVERSATION.
        user: { role: 'BIGBOSS' },
      });
    const app = await buildApp({ prisma });

    const res = await app.inject({
      method: 'PATCH',
      url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`,
      payload: {},
    });

    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('et un ADMIN de plateforme ne bannit toujours pas le créateur — au niveau, jamais au-dessus', async () => {
    const app = await buildApp({
      prisma: makePrisma({ currentRole: 'member', targetRole: 'creator' }),
      platformRole: 'BIGBOSS',
    });

    const res = await app.inject({
      method: 'PATCH',
      url: `/conversations/${CONV_ID}/participants/${TARGET_ID}/ban`,
      payload: {},
    });

    expect(res.statusCode).toBe(403);
    await app.close();
  });
});
