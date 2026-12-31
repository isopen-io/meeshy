/**
 * Invitations en attente d'un mineur déclaré (#14481, critère 2).
 *
 * L'invitation ne fait pas entrer la personne : elle pose une demande
 * `pending` (`via: 'invited-minor'`) que SEUL l'invité tranche. Un tiers,
 * un intendant, ou une demande périmée (TTL de
 * `community-join-request-lifecycle.ts`) rendent le 404 générique — sans
 * nommer l'inviteur ni l'âge. L'acceptation écrit le membre par le chemin
 * d'admission existant ; le refus écrit `rejected`, sans membre.
 *
 * Le module `minor-invitations` n'existe pas encore : le montage essaie de
 * l'enregistrer dynamiquement, et retombe sur `communityRoutes` (qui le
 * montera si l'implémentation le branche là). Avant l'implémentation, les
 * routes n'existent pas : les statuts attendus échouent, pas l'import.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

jest.mock('../../../../services/achievements/CerclesAchievements', () => ({
  CerclesAchievements: jest.fn().mockImplementation(() => ({ recordEvent: jest.fn().mockResolvedValue(undefined) })),
}));

jest.mock('../../../../services/community-member-broadcast', () => ({
  ...(jest.requireActual('../../../../services/community-member-broadcast') as Record<string, unknown>),
  scheduleCommunityMemberBroadcastFrom: jest.fn(),
}));

import { communityRoutes } from '../../../../routes/communities';
import { matchesMongoWhere } from '../../../helpers/mongo-where';

const STEWARD = '507f1f77bcf86cd799430011';
const INVITEE = '507f1f77bcf86cd799430022';
const THIRD = '507f1f77bcf86cd799430033';
const COMMUNITY = '507f1f77bcf86cd799430044';
const REQUEST = '507f1f77bcf86cd799430055';

type Row = Record<string, unknown>;

const FRESH = new Date();
const EXPIRED = new Date(Date.now() - 31 * 24 * 3_600_000);

function makePrisma(createdAt: Date = FRESH) {
  const joinRequests: Row[] = [
    { id: REQUEST, communityId: COMMUNITY, userId: INVITEE, status: 'pending', via: 'invited-minor', country: null, createdAt },
  ];
  const members: Row[] = [];
  const prisma = {
    community: {
      findFirst: jest.fn<any>().mockResolvedValue({
        id: COMMUNITY, createdBy: STEWARD, isPrivate: false,
        members: [{ userId: STEWARD, role: 'admin' }],
      }),
    },
    communityMember: {
      findFirst: jest.fn<any>(async ({ where }: { where: Row }) =>
        members.find((row) => matchesMongoWhere(row, where)) ?? null),
      create: jest.fn<any>(async ({ data }: { data: Row }) => {
        const row = { isActive: true, leftAt: null, user: { id: data.userId, username: 'minor', displayName: 'Minor', avatar: null, isOnline: true, deactivatedAt: null }, ...data };
        members.push(row);
        return row;
      }),
      update: jest.fn<any>(async ({ data }: { data: Row }) => ({ ...data })),
    },
    communityJoinRequest: {
      findFirst: jest.fn<any>(async ({ where }: { where: Row }) =>
        joinRequests.find((row) => matchesMongoWhere(row, where)) ?? null),
      findMany: jest.fn<any>(async ({ where }: { where?: Row } = {}) =>
        joinRequests.filter((row) => matchesMongoWhere(row, where))),
      updateMany: jest.fn<any>(async ({ where, data }: { where: Row; data: Row }) => {
        let count = 0;
        for (const row of joinRequests) {
          if (matchesMongoWhere(row, where)) { Object.assign(row, data); count++; }
        }
        return { count };
      }),
    },
    user: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findUnique: jest.fn<any>().mockResolvedValue({ blockedUserIds: [], isActive: true, deletedAt: null, deactivatedAt: null }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    friendRequest: { findMany: jest.fn<any>().mockResolvedValue([]), findFirst: jest.fn<any>().mockResolvedValue(null) },
    userRelation: { findMany: jest.fn<any>().mockResolvedValue([]), findFirst: jest.fn<any>().mockResolvedValue(null) },
  };
  return { prisma, joinRequests, members };
}

const apps: FastifyInstance[] = [];

async function build(viewer: string, createdAt: Date = FRESH) {
  const { prisma, joinRequests, members } = makePrisma(createdAt);
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (req: any) => {
    req.authContext = {
      isAuthenticated: true, userId: viewer, hasFullAccess: true,
      registeredUser: { id: viewer, username: 'v', displayName: 'V', role: 'USER' },
    };
  });
  app.decorate('prisma', prisma as any);
  let registered = false;
  try {
    const mod = (await import('../../../../routes/communities/minor-invitations')) as Record<string, unknown>;
    const register = Object.values(mod).find(
      (value): value is (...args: never[]) => unknown =>
        typeof value === 'function' && /invitation/i.test((value as { name?: string }).name ?? ''),
    );
    if (register) {
      await register(app as never, { engagement: { recordActivity: jest.fn().mockResolvedValue(undefined) } } as never);
      registered = true;
    }
  } catch {
    // Module absent : `communityRoutes` ci-dessous n'enregistre pas ces routes
    // non plus ; les statuts attendus échoueront, l'import ne le masquera pas.
  }
  if (!registered) await communityRoutes(app);
  await app.ready();
  apps.push(app);
  return { app, prisma, joinRequests, members };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

const accept = (app: FastifyInstance) =>
  app.inject({ method: 'POST', url: `/communities/${COMMUNITY}/invitations/${REQUEST}/accept` });
const decline = (app: FastifyInstance) =>
  app.inject({ method: 'POST', url: `/communities/${COMMUNITY}/invitations/${REQUEST}/decline` });

describe('POST /communities/:id/invitations/:requestId/accept — le consentement est celui de l’invité (#14481)', () => {
  it('l’invité accepte : 200 et le membre est écrit, la demande passe à accepted', async () => {
    const { app, prisma, joinRequests, members } = await build(INVITEE);

    const res = await accept(app);

    expect(res.statusCode).toBe(200);
    expect(members).toHaveLength(1);
    expect(members[0]).toEqual(expect.objectContaining({ communityId: COMMUNITY, userId: INVITEE }));
    expect(prisma.communityMember.create).toHaveBeenCalledTimes(1);
    expect(joinRequests[0].status).toBe('accepted');
  });

  it('un tiers ne peut pas accepter : 404 générique, aucun membre, demande toujours en attente', async () => {
    const { app, prisma, joinRequests, members } = await build(THIRD);

    const res = await accept(app);

    expect(res.statusCode).toBe(404);
    expect(members).toHaveLength(0);
    expect(prisma.communityMember.create).not.toHaveBeenCalled();
    expect(joinRequests[0].status).toBe('pending');
    expect(res.body).not.toContain(STEWARD);
  });

  it('un intendant ne peut pas accepter à la place de l’invité : 404, aucun membre', async () => {
    const { app, prisma, joinRequests, members } = await build(STEWARD);

    const res = await accept(app);

    expect(res.statusCode).toBe(404);
    expect(members).toHaveLength(0);
    expect(prisma.communityMember.create).not.toHaveBeenCalled();
    expect(joinRequests[0].status).toBe('pending');
  });

  it('une invitation périmée (TTL dépassé) rend 404 et n’écrit aucun membre', async () => {
    const { app, prisma, members } = await build(INVITEE, EXPIRED);

    const res = await accept(app);

    expect(res.statusCode).toBe(404);
    expect(members).toHaveLength(0);
    expect(prisma.communityMember.create).not.toHaveBeenCalled();
  });
});

describe('POST /communities/:id/invitations/:requestId/decline — le refus est celui de l’invité (#14481)', () => {
  it('l’invité refuse : 200, la demande passe à rejected, aucun membre', async () => {
    const { app, prisma, joinRequests, members } = await build(INVITEE);

    const res = await decline(app);

    expect(res.statusCode).toBe(200);
    expect(joinRequests[0].status).toBe('rejected');
    expect(members).toHaveLength(0);
    expect(prisma.communityMember.create).not.toHaveBeenCalled();
  });

  it('un tiers ne peut pas refuser : 404, la demande reste en attente', async () => {
    const { app, joinRequests } = await build(THIRD);

    const res = await decline(app);

    expect(res.statusCode).toBe(404);
    expect(joinRequests[0].status).toBe('pending');
  });

  it('une invitation périmée rend 404 au refus, sans bascule', async () => {
    const { app, joinRequests } = await build(INVITEE, EXPIRED);

    const res = await decline(app);

    expect(res.statusCode).toBe(404);
    expect(joinRequests[0].status).toBe('pending');
  });
});
