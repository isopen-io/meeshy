/**
 * #20576 — rejuger les salles `post:<id>` déjà rejointes quand l'accès est
 * perdu hors de `PUT /posts/:postId` : départ / delete-for-me / ban / retrait
 * d'un contact DM, sortie / retrait d'une communauté, modération en PRIVATE.
 *
 * Chaque geste est joué à travers sa route (ou sa fonction de geste) sur un
 * double Prisma d'ÉTAT : la lecture d'accès qui suit l'écriture voit le
 * départ posé, comme en production. Le lecteur joint avant le geste
 * doit sortir de la salle ; l'auteur, lui, y reste.
 *
 * @jest-environment node
 */

import { afterEach, describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

jest.mock('../../../utils/conversation-id-cache', () => ({
  resolveConversationId: jest.fn(async (_prisma: unknown, id: string) => id),
}));

jest.mock('../../../utils/participant-lookup-cache', () => ({
  invalidateParticipantLookup: jest.fn(),
}));

import { matchesMongoWhere } from '../../helpers/mongo-where';
import { registerLeaveRoutes } from '../../../routes/conversations/leave';
import { performConversationDeleteForMe } from '../../../routes/conversations/delete-for-me';
import { bannirParticipant } from '../../../routes/conversations/participant-ban-core';
import { registerParticipantRemovalRoute } from '../../../routes/conversations/participant-removal';
import { registerMembershipRoutes } from '../../../routes/communities/membership';
import { registerMemberRoutes } from '../../../routes/communities/members';
import { writeModerationPlans } from '../../../routes/admin/publication-moderation-writer';
import { scheduleCommunityDeletedBroadcast } from '../../../services/community-deleted-broadcast';
import { setPostRoomAccessProvider } from '../../../socketio/postRoomAccess';

const AUTHOR = '507f1f77bcf86cd799439011';
const READER = '507f1f77bcf86cd799439012';
const ADMIN = '507f1f77bcf86cd799439013';
const POST = '507f1f77bcf86cd799439021';
const CONV = '507f1f77bcf86cd799439022';
const COMM = '507f1f77bcf86cd799439023';

type Row = Record<string, unknown>;

function matches(row: Row, where: Row = {}): boolean {
  for (const [key, value] of Object.entries(where)) {
    if (key === 'conversation') {
      if (typeof value === 'object' && value !== null && 'type' in value && row.conversationType !== (value as Row).type) return false;
      continue;
    }
    if (key === 'OR') {
      if (!(value as Row[]).some((clause) => matchesMongoWhere(row, clause))) return false;
      continue;
    }
    if (typeof value === 'object' && value !== null && 'in' in value) {
      if (!(value as { in: unknown[] }).in.includes(row[key])) return false;
      continue;
    }
    if (typeof value === 'object' && value !== null) continue; // filtres relationnels / dates : hors sujet ici
    if (row[key] !== value) return false;
  }
  return true;
}

function collection(rows: Row[]) {
  return {
    findFirst: async ({ where }: { where?: Row } = {}) => rows.find((row) => matches(row, where)) ?? null,
    findMany: async ({ where }: { where?: Row } = {}) => rows.filter((row) => matches(row, where)),
    update: async ({ where, data }: { where: Row; data: Row }) => {
      const row = rows.find((candidate) => matches(candidate, where));
      if (row) Object.assign(row, data);
      return row ?? null;
    },
    updateMany: async ({ where, data }: { where?: Row; data: Row }) => {
      const matched = rows.filter((row) => matches(row, where ?? {}));
      matched.forEach((row) => Object.assign(row, data));
      return { count: matched.length };
    },
    create: async ({ data }: { data: Row }) => data,
    createMany: async ({ data }: { data: Row[] }) => ({ count: data.length }),
    count: async () => rows.length,
    deleteMany: async () => ({ count: 0 }),
  };
}

type Socket = { readonly rooms: Set<string>; readonly leave: jest.Mock };

function makeSocket(userId: string, rooms: string[]): Socket {
  const roomSet = new Set(rooms);
  const leave = jest.fn((room: string) => { roomSet.delete(room); });
  return { rooms: roomSet, leave };
}

function makeIo(sockets: Socket[]) {
  const inAny = (room: string | string[]) => sockets.filter((socket) => [...[].concat(room as never)].some((one) => socket.rooms.has(one)));
  const chain = (rooms: string[]) => ({
    to: (room: string | string[]) => chain([...rooms, ...[].concat(room as never)]),
    except: () => chain(rooms),
    emit: () => undefined,
    in: (room: string | string[]) => ({
      fetchSockets: async () => inAny(room),
      socketsLeave: jest.fn(),
      to: (next: string | string[]) => chain([...[].concat(room as never), ...[].concat(next as never)]),
    }),
  });
  return {
    to: (room: string | string[]) => chain([].concat(room as never)),
    in: (room: string | string[]) => ({
      fetchSockets: async () => inAny(room),
      socketsLeave: jest.fn(),
      to: (next: string | string[]) => chain([...[].concat(room as never), ...[].concat(next as never)]),
    }),
  };
}

const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

function buildWorld(post: Row) {
  const participants: Row[] = [
    { id: 'p-author', conversationId: CONV, userId: AUTHOR, role: 'member', displayName: 'Auteur', isActive: true, bannedAt: null, conversationType: 'direct' },
    { id: 'p-reader', conversationId: CONV, userId: READER, role: 'member', displayName: 'Lecteur', isActive: true, bannedAt: null, conversationType: 'direct' },
    { id: 'p-admin', conversationId: CONV, userId: ADMIN, role: 'admin', displayName: 'Modo', isActive: true, bannedAt: null, conversationType: 'direct' },
  ];
  const communityMembers: Row[] = [
    { id: 'm-author', communityId: COMM, userId: AUTHOR, role: 'admin', leftAt: null },
    { id: 'm-reader', communityId: COMM, userId: READER, role: 'member', leftAt: null },
    { id: 'm-admin', communityId: COMM, userId: ADMIN, role: 'admin', leftAt: null },
  ];
  const posts: Row[] = [post];
  const prisma: Record<string, unknown> = {
    participant: collection(participants),
    communityMember: collection(communityMembers),
    post: {
      findFirst: async ({ where }: { where: { id: string } }) => posts.find((candidate) => candidate.id === where.id) ?? null,
      findMany: async ({ where }: { where?: Row } = {}) => {
        const ids = (where?.id as { in?: string[] } | undefined)?.in;
        return posts
          .filter((candidate) => !ids || ids.includes(candidate.id as string))
          .filter((candidate) => where?.authorId === undefined || (candidate.authorId === where.authorId && candidate.visibility === where.visibility))
          .filter((candidate) => {
            const or = where?.OR as Row[] | undefined;
            return !or || or.some((clause) => clause.repostOfId === candidate.repostOfId || clause.originalRepostOfId === candidate.originalRepostOfId);
          })
          .map((candidate) => ({ id: candidate.id }));
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const target = posts.find((candidate) => candidate.id === where.id);
        if (!target) return { count: 0 };
        Object.assign(target, data);
        return { count: 1 };
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const target = posts.find((candidate) => candidate.id === where.id);
        if (target) Object.assign(target, data);
        return target ?? null;
      },
    },
    postMention: {
      findUnique: async () => null,
      findMany: async () => [],
    },
    community: {
      findFirst: async () => ({ id: COMM, createdBy: AUTHOR, isPrivate: false, deletedAt: null, members: [{ role: 'admin' }] }),
    },
    conversation: {
      findFirst: async () => ({ id: CONV, type: 'direct', isActive: true }),
      update: async ({ data }: { data: Row }) => ({ id: CONV, ...data }),
      updateMany: async () => ({ count: 0 }),
      count: async () => 0,
    },
    user: {
      findFirst: async () => null,
      findMany: async ({ where }: { where?: Row } = {}) => {
        const ids = (where?.id as { in?: string[] } | undefined)?.in;
        return ids ? ids.map((id) => ({ id })) : [];
      },
      findUnique: async () => ({ blockedUserIds: [] as string[] }),
      findRaw: async () => [],
    },
    userRelation: { findUnique: async () => null },
    friendRequest: { findFirst: async () => null },
    message: { create: async ({ data }: { data: Row }) => ({ id: 'msg-1', ...data }), deleteMany: async () => ({ count: 0 }) },
    notification: { findMany: async () => [] },
    agentUserRole: { deleteMany: async () => ({ count: 0 }) },
    conversationShareLink: { updateMany: async () => ({ count: 0 }) },
    adminAuditLog: { createMany: async ({ data }: { data: Row[] }) => ({ count: data.length }) },
    $transaction: async (ops: unknown) => (Array.isArray(ops) ? Promise.all(ops) : ops),
  };
  const reader = makeSocket(READER, [ROOMS.user(READER), ROOMS.post(POST), ROOMS.conversation(CONV)]);
  const author = makeSocket(AUTHOR, [ROOMS.user(AUTHOR), ROOMS.post(POST), ROOMS.conversation(CONV)]);
  const sockets = [reader, author];
  const io = makeIo(sockets);
  const socketIOHandler = { getManager: () => ({ getIO: () => io, invalidateParticipantCache: jest.fn() }) };
  setPostRoomAccessProvider(() => ({ io: io as never, prisma: prisma as never }));
  return { prisma, participants, communityMembers, reader, author, sockets, io, socketIOHandler };
}

afterEach(() => setPostRoomAccessProvider(undefined));

const friendsPost = (): Row => ({
  id: POST, authorId: AUTHOR, visibility: 'FRIENDS', visibilityUserIds: [], expiresAt: null, communityId: null,
  type: 'POST', isQuote: false, repostOfId: null, originalRepostOfId: null, commentsDisabled: false,
});

const communityPost = (): Row => ({
  ...friendsPost(), visibility: 'COMMUNITY', communityId: COMM,
});

function authAs(userId: string) {
  return async (req: FastifyRequest) => {
    (req as unknown as { authContext: unknown }).authContext = {
      isAuthenticated: true, userId, registeredUser: { id: userId, role: 'USER' },
    };
  };
}

describe('contact DM perdu — la salle post:<id> se réévalue', () => {
  it('départ DM : le lecteur joint sort, l’auteur reste', async () => {
    const world = buildWorld(friendsPost());
    const app: FastifyInstance = Fastify({ logger: false });
    app.decorate('socketIOHandler', world.socketIOHandler as never);
    app.decorate('prisma', world.prisma as never);
    registerLeaveRoutes(app, world.prisma as never, jest.fn(), authAs(READER));
    await app.ready();

    const res = await app.inject({ method: 'POST', url: `/conversations/${CONV}/leave`, payload: {} });
    await settle();

    expect(res.statusCode).toBe(200);
    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
    await app.close();
  });

  it('l’AUTEUR quitte le DM : le lecteur, resté, perd ses publications Amis', async () => {
    const world = buildWorld(friendsPost());
    const app: FastifyInstance = Fastify({ logger: false });
    app.decorate('socketIOHandler', world.socketIOHandler as never);
    app.decorate('prisma', world.prisma as never);
    registerLeaveRoutes(app, world.prisma as never, jest.fn(), authAs(AUTHOR));
    await app.ready();

    const res = await app.inject({ method: 'POST', url: `/conversations/${CONV}/leave`, payload: {} });
    await settle();

    expect(res.statusCode).toBe(200);
    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
    await app.close();
  });

  it('quitter un GROUPE ne fait sortir personne : il n’ouvrait rien', async () => {
    const world = buildWorld({ ...friendsPost(), visibility: 'PUBLIC' });
    world.participants.forEach((row) => { row.conversationType = 'group'; });
    const app: FastifyInstance = Fastify({ logger: false });
    app.decorate('socketIOHandler', world.socketIOHandler as never);
    app.decorate('prisma', world.prisma as never);
    registerLeaveRoutes(app, world.prisma as never, jest.fn(), authAs(READER));
    await app.ready();

    await app.inject({ method: 'POST', url: `/conversations/${CONV}/leave`, payload: {} });
    await settle();

    expect(world.reader.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
    await app.close();
  });

  it('delete-for-me DM : le lecteur joint sort, l’auteur reste', async () => {
    const world = buildWorld(friendsPost());
    const fastify = { socketIOHandler: world.socketIOHandler, prisma: world.prisma } as never;

    await performConversationDeleteForMe(fastify, world.prisma as never, { userId: READER, rawConversationId: CONV });
    await settle();

    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
  });

  it('ban DM : le lecteur joint sort, l’auteur reste', async () => {
    const world = buildWorld(friendsPost());

    const result = await bannirParticipant({
      prisma: world.prisma as never,
      conversationIdentifier: CONV,
      targetKey: READER,
      currentUserId: ADMIN,
      platformRole: 'USER',
      socketIO: world.socketIOHandler as never,
    });
    await settle();

    expect(result).toMatchObject({ genre: 'ok' });
    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
  });

  it('retrait DM par un modérateur : le lecteur joint sort, l’auteur reste', async () => {
    const world = buildWorld(friendsPost());
    const app: FastifyInstance = Fastify({ logger: false });
    app.decorate('socketIOHandler', world.socketIOHandler as never);
    app.decorate('prisma', world.prisma as never);
    registerParticipantRemovalRoute(app, world.prisma as never, authAs(ADMIN));
    await app.ready();

    const res = await app.inject({ method: 'DELETE', url: `/conversations/${CONV}/participants/${READER}` });
    await settle();

    expect(res.statusCode).toBe(200);
    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
    await app.close();
  });
});

describe('communauté perdue — la salle post:<id> se réévalue', () => {
  it('sortie de communauté : le lecteur joint sort, l’auteur reste', async () => {
    const world = buildWorld(communityPost());
    const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('authenticate', async (req: Record<string, unknown>) => {
      req.authContext = { isAuthenticated: true, userId: READER, hasFullAccess: true, registeredUser: { id: READER, username: 'reader', displayName: 'Lecteur', role: 'USER' } };
    });
    app.decorate('prisma', world.prisma as never);
    app.decorate('socketIOHandler', world.socketIOHandler as never);
    await registerMembershipRoutes(app);
    await app.ready();

    const res = await app.inject({ method: 'POST', url: `/communities/${COMM}/leave` });
    await settle();

    expect(res.statusCode).toBe(200);
    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
    await app.close();
  });

  it('l’AUTEUR est retiré de la communauté : ses lecteurs perdent ses publications Communauté', async () => {
    const world = buildWorld({ ...communityPost(), communityId: null });
    world.prisma.community = {
      findFirst: async () => ({ id: COMM, createdBy: ADMIN, isPrivate: false, deletedAt: null, members: [{ role: 'admin' }] }),
    };
    const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('authenticate', async (req: Record<string, unknown>) => {
      req.authContext = { isAuthenticated: true, userId: ADMIN, hasFullAccess: true, registeredUser: { id: ADMIN, username: 'admin', displayName: 'Modo', role: 'USER' } };
    });
    app.decorate('prisma', world.prisma as never);
    app.decorate('socketIOHandler', world.socketIOHandler as never);
    await registerMemberRoutes(app);
    await app.ready();

    const res = await app.inject({ method: 'DELETE', url: `/communities/${COMM}/members/${AUTHOR}` });
    await settle();

    expect(res.statusCode).toBe(200);
    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
    await app.close();
  });

  it('communauté supprimée : ses anciens membres sortent, l’auteur reste', async () => {
    const world = buildWorld({ ...communityPost(), communityId: null });
    world.communityMembers.length = 0;

    scheduleCommunityDeletedBroadcast(
      { deliver: jest.fn() },
      { communityId: COMM, reason: 'deleted', audience: [AUTHOR, READER, ADMIN] },
      { afterResponse: (run) => { void run(); } },
    );
    await settle();

    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
  });

  it('retrait d’un membre par un admin : le lecteur joint sort, l’auteur reste', async () => {
    const world = buildWorld(communityPost());
    const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('authenticate', async (req: Record<string, unknown>) => {
      req.authContext = { isAuthenticated: true, userId: ADMIN, hasFullAccess: true, registeredUser: { id: ADMIN, username: 'admin', displayName: 'Modo', role: 'USER' } };
    });
    app.decorate('prisma', world.prisma as never);
    app.decorate('socketIOHandler', world.socketIOHandler as never);
    await registerMemberRoutes(app);
    await app.ready();

    const res = await app.inject({ method: 'DELETE', url: `/communities/${COMM}/members/${READER}` });
    await settle();

    expect(res.statusCode).toBe(200);
    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
    await app.close();
  });
});

describe('modération hors PUT /posts/:postId — la salle post:<id> se réévalue', () => {
  it('passage en PRIVATE par writeModerationPlans : le lecteur joint sort, l’auteur reste', async () => {
    const world = buildWorld({ ...friendsPost(), visibility: 'PUBLIC' });
    const tx = {
      post: world.prisma.post,
      adminAuditLog: world.prisma.adminAuditLog,
    };
    const fastify = {
      prisma: { ...world.prisma, $transaction: async (run: (client: typeof tx) => Promise<unknown>) => run(tx) },
      socketIOHandler: world.socketIOHandler,
      log: { warn: jest.fn(), error: jest.fn() },
    } as never;
    const request = { ip: '127.0.0.1', headers: {} } as never;
    const plan = {
      row: {
        id: POST, authorId: AUTHOR, type: 'POST', visibility: 'PUBLIC', visibilityUserIds: [],
        moderationHiddenAt: null, moderationHiddenById: null, moderationPriorVisibility: null,
        repostOfId: null, originalRepostOfId: null,
      },
      before: { visibility: 'PUBLIC', moderationHiddenAt: null, moderationHiddenById: null, moderationPriorVisibility: null },
      after: { visibility: 'PRIVATE', moderationHiddenAt: null, moderationHiddenById: null, moderationPriorVisibility: null },
    };

    const applied = await writeModerationPlans(fastify, request, {
      writes: [plan as never],
      actorId: ADMIN,
      metadataOf: () => ({}),
    });
    await settle();

    expect(applied).toHaveLength(1);
    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
  });
});
