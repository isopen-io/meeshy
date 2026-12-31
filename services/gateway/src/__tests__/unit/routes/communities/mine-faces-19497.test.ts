/**
 * « Mes communautés » sert ce que le billet d'un lien de communauté montre
 * (#19497) : l'état, la date de création, l'effectif ACTIF et, pour une
 * communauté que le lecteur anime, une pile d'au plus trois visages.
 *
 * Le client iOS (`APICommunityMini`) EXIGE `isActive` et `createdAt` : sans
 * eux, la famille « Communauté » de « Liens créés » ne se décodait jamais.
 *
 * Un visage, c'est `{ id, name, avatar }` et rien d'autre — ni présence, ni
 * pseudo, ni rôle, ni coordonnée. Un simple membre n'en reçoit aucun : la
 * pile ne sert que le billet d'un intendant.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

import { activeMembers } from '../../../../services/community-activity-reads';
import { registerMembershipRoutes } from '../../../../routes/communities/membership';

const VIEWER = '507f1f77bcf86cd799430011';
const CREATED_AT = new Date('2026-10-01T10:00:00Z');

const membership = (id: string, role: string) => ({
  id: `m-${id}`,
  userId: VIEWER,
  role,
  isActive: true,
  community: {
    id,
    name: `Communauté ${id}`,
    identifier: `mshy_${id}`,
    avatar: null,
    isPrivate: false,
    joinLinkPausedAt: null,
    isActive: true,
    createdAt: CREATED_AT,
  },
});

const face = (id: string, displayName: string | null, username = `u_${id}`) => ({
  user: {
    id,
    username,
    displayName,
    avatar: `/a/${id}.jpg`,
    isOnline: true,
    lastActiveAt: new Date('2026-12-01T00:00:00Z'),
    email: `${id}@exemple.fr`,
    phoneNumber: '+33600000000',
  },
});

type Faces = Record<string, ReturnType<typeof face>[]>;

function makePrisma(params: {
  readonly rows: readonly unknown[];
  readonly counts?: Record<string, number>;
  readonly faces?: Faces;
}) {
  const findMany = jest.fn<any>().mockImplementation(async (query: any) => {
    if (query.where?.userId) return params.rows;
    const communityId = query.where?.communityId as string;
    return (params.faces?.[communityId] ?? []).slice(0, query.take ?? 100);
  });
  const groupBy = jest.fn<any>().mockResolvedValue(
    Object.entries(params.counts ?? {}).map(([communityId, n]) => ({ communityId, _count: { _all: n } })),
  );
  return { communityMember: { findMany, groupBy } } as any;
}

const apps: FastifyInstance[] = [];

async function build(prisma: any): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (req: any) => {
    req.authContext = { isAuthenticated: true, userId: VIEWER, hasFullAccess: true, registeredUser: { id: VIEWER, role: 'USER' } };
  });
  app.decorate('prisma', prisma);
  await registerMembershipRoutes(app, { engagement: { recordActivity: jest.fn<any>() } as any });
  await app.ready();
  apps.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

const rowsOf = (res: { json: () => any }) => res.json().data as Array<Record<string, unknown>>;

describe('GET /communities/mine — le billet d’un lien de communauté (#19497)', () => {
  it('sert isActive, createdAt et l’effectif actif, que le client iOS exige', async () => {
    const app = await build(makePrisma({ rows: [membership('a', 'admin'), membership('b', 'member')], counts: { a: 42 } }));
    const res = await app.inject({ method: 'GET', url: '/communities/mine' });
    expect(res.statusCode).toBe(200);
    expect(rowsOf(res).map((row) => [row.id, row.isActive, row.createdAt, row.memberCount])).toEqual([
      ['a', true, CREATED_AT.toISOString(), 42],
      ['b', true, CREATED_AT.toISOString(), 0],
    ]);
  });

  it('compte l’effectif de toute la page en UNE lecture, sur les seules lignes actives', async () => {
    const prisma = makePrisma({ rows: [membership('a', 'admin'), membership('b', 'member'), membership('c', 'moderator')] });
    const app = await build(prisma);
    await app.inject({ method: 'GET', url: '/communities/mine' });
    expect(prisma.communityMember.groupBy).toHaveBeenCalledTimes(1);
    const [query] = prisma.communityMember.groupBy.mock.calls[0];
    expect(query.by).toEqual(['communityId']);
    expect(query.where).toEqual({ communityId: { in: ['a', 'b', 'c'] }, ...activeMembers });
  });

  it('sert à l’intendant au plus trois visages, les plus récents, nommés par leur nom affiché', async () => {
    const prisma = makePrisma({
      rows: [membership('a', 'admin'), membership('m', 'moderator')],
      faces: {
        a: [face('u4', 'Dora'), face('u3', null, 'claude'), face('u2', 'Bao'), face('u1', 'Ada')],
        m: [face('u9', 'Iris')],
      },
    });
    const app = await build(prisma);
    const rows = rowsOf(await app.inject({ method: 'GET', url: '/communities/mine?role=admin,moderator' }));
    expect(rows.map((row) => [row.id, row.memberPreviews])).toEqual([
      ['a', [
        { id: 'u4', name: 'Dora', avatar: '/a/u4.jpg' },
        { id: 'u3', name: 'claude', avatar: '/a/u3.jpg' },
        { id: 'u2', name: 'Bao', avatar: '/a/u2.jpg' },
      ]],
      ['m', [{ id: 'u9', name: 'Iris', avatar: '/a/u9.jpg' }]],
    ]);
    const previewQueries = prisma.communityMember.findMany.mock.calls
      .map(([query]: any[]) => query)
      .filter((query: any) => !query.where?.userId);
    expect(previewQueries).toHaveLength(2);
    previewQueries.forEach((query: any) => {
      expect(query.where).toMatchObject(activeMembers);
      expect(query.orderBy).toEqual({ joinedAt: 'desc' });
      expect(query.take).toBe(3);
      expect(Object.keys(query.select.user.select).sort()).toEqual(['avatar', 'displayName', 'id', 'username']);
    });
  });

  it('ne sert aucun visage à un simple membre, et ne les lit pas', async () => {
    const prisma = makePrisma({ rows: [membership('b', 'member')], faces: { b: [face('u1', 'Ada')] } });
    const app = await build(prisma);
    const [row] = rowsOf(await app.inject({ method: 'GET', url: '/communities/mine' }));
    expect(row).not.toHaveProperty('memberPreviews');
    expect(prisma.communityMember.findMany).toHaveBeenCalledTimes(1);
  });

  it('un visage ne porte ni présence, ni pseudo, ni coordonnée', async () => {
    const app = await build(makePrisma({ rows: [membership('a', 'admin')], faces: { a: [face('u1', 'Ada')] } }));
    const res = await app.inject({ method: 'GET', url: '/communities/mine' });
    const [row] = rowsOf(res);
    const previews = row.memberPreviews as Array<Record<string, unknown>>;
    expect(Object.keys(previews[0]).sort()).toEqual(['avatar', 'id', 'name']);
    const body = res.body;
    ['isOnline', 'lastActiveAt', 'u_u1', 'exemple.fr', '+33600000000', '2026-12-01'].forEach((leak) => {
      expect(body).not.toContain(leak);
    });
  });

  it('une communauté sans membre actif lu rend une pile vide, jamais une erreur', async () => {
    const app = await build(makePrisma({ rows: [membership('a', 'admin')] }));
    const [row] = rowsOf(await app.inject({ method: 'GET', url: '/communities/mine' }));
    expect(row.memberPreviews).toEqual([]);
    expect(row.memberCount).toBe(0);
  });
});
