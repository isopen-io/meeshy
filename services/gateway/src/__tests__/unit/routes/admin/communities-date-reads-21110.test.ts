/**
 * #21110 — la supervision admin lit les dates : le filtre de requête
 * `isActive=true/false` reste inchangé côté fil, mais devient un filtre sur
 * `leftAt` en base, et les réponses servent un `isActive` DÉRIVÉ de la date
 * (`deletedAt` pour la fiche, `leftAt` pour les membres), jamais le champ
 * stocké.
 *
 * @jest-environment node
 */

import Fastify, { type FastifyInstance } from 'fastify';
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));
jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn<any>().mockReturnValue({
      info: jest.fn<any>(),
      warn: jest.fn<any>(),
      error: jest.fn<any>(),
      debug: jest.fn<any>(),
    }),
  },
}));

import { registerCommunityOversightRoutes } from '../../../../routes/admin/communities-oversight';

const ACTOR = '507f1f77bcf86cd799439011';
const AWA = '507f1f77bcf86cd799439021';
const JEAN = '507f1f77bcf86cd799439022';
const COMMUNITY = '507f1f77bcf86cd799439051';
const LEFT = new Date('2026-03-01T00:00:00.000Z');

const awa = { id: AWA, username: 'awa', displayName: 'Awa Diop', avatar: 'https://cdn/awa.png' };
const jean = { id: JEAN, username: 'jean', displayName: null, avatar: null };

type Json = Record<string, unknown>;

const orBranchesOf = (where: Json): readonly Json[] => [
  ...(Array.isArray(where.OR) ? (where.OR as Json[]) : []),
  ...(Array.isArray(where.AND)
    ? (where.AND as Json[]).flatMap((part) => (Array.isArray(part.OR) ? (part.OR as Json[]) : []))
    : []),
];

const expectUnsetOrNull = (where: Json, field: 'leftAt'): void => {
  expect(JSON.stringify(where)).not.toContain('"isActive"');
  expect(orBranchesOf(where)).toEqual(expect.arrayContaining([{ [field]: null }, { [field]: { isSet: false } }]));
};

const expectDateSet = (where: Json, field: 'leftAt'): void => {
  expect(JSON.stringify(where)).not.toContain('"isActive"');
  expect(JSON.stringify(where)).toMatch(/"not"\s*:\s*null|"isSet"\s*:\s*true/);
  expect(JSON.stringify(where)).toContain(`"${field}"`);
};

function makePrisma(communityRow: Json) {
  return {
    community: {
      findUnique: jest.fn<any>().mockResolvedValue(communityRow),
      findMany: jest.fn<any>().mockResolvedValue([]),
      count: jest.fn<any>().mockResolvedValue(0),
      update: jest.fn<any>().mockResolvedValue({}),
    },
    communityMember: {
      count: jest.fn<any>().mockResolvedValue(0),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    conversation: {
      count: jest.fn<any>().mockResolvedValue(0),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    post: { count: jest.fn<any>().mockResolvedValue(0) },
    participant: { findMany: jest.fn<any>().mockResolvedValue([]) },
    adminAuditLog: { create: jest.fn<any>().mockResolvedValue({}) },
  } as any;
}

async function buildApp(prisma: any): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  app.decorate('authenticate', async (request: any) => {
    request.authContext = {
      isAuthenticated: true,
      isAnonymous: false,
      userId: ACTOR,
      registeredUser: { id: ACTOR, role: 'ADMIN', username: 'acteur' },
    };
  });
  registerCommunityOversightRoutes(app);
  await app.ready();
  return app;
}

const memberRows = [
  { id: 'm-active', role: 'member', joinedAt: new Date('2026-01-10T08:00:00.000Z'), leftAt: null, user: awa },
  { id: 'm-left', role: 'member', joinedAt: new Date('2026-01-10T08:00:00.000Z'), leftAt: LEFT, user: jean },
];

describe('admin — la liste des membres filtre sur leftAt, sert isActive dérivé (#21110)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('?isActive=true devient unsetOrNull(leftAt) et la réponse dérive de leftAt', async () => {
    const prisma = makePrisma({ id: COMMUNITY });
    prisma.communityMember.findMany.mockResolvedValue(memberRows);
    const app = await buildApp(prisma);

    const res = await app.inject({ method: 'GET', url: `/communities/${COMMUNITY}/members?isActive=true` });
    expect(res.statusCode).toBe(200);
    const where = prisma.communityMember.findMany.mock.calls[0][0].where as Json;
    expectUnsetOrNull(where, 'leftAt');
    const select = prisma.communityMember.findMany.mock.calls[0][0].select as Json;
    expect(select.deletedAt ?? select.leftAt).toBe(true);
    expect(Object.keys(select)).not.toContain('isActive');
    expect(JSON.parse(res.body).data.map((row: Json) => row.isActive)).toEqual([true, false]);
    await app.close();
  });

  it('?isActive=false devient une date posée, jamais isActive: false', async () => {
    const prisma = makePrisma({ id: COMMUNITY });
    prisma.communityMember.findMany.mockResolvedValue(memberRows);
    const app = await buildApp(prisma);

    const res = await app.inject({ method: 'GET', url: `/communities/${COMMUNITY}/members?isActive=false` });
    expect(res.statusCode).toBe(200);
    expectDateSet(prisma.communityMember.findMany.mock.calls[0][0].where as Json, 'leftAt');
    await app.close();
  });
});

describe('admin — la fiche compte et sert par deletedAt / leftAt (#21110)', () => {
  beforeEach(() => jest.clearAllMocks());

  const ficheRow = (over: Json): Json => ({
    id: COMMUNITY,
    identifier: 'mshy_lycee-njanda',
    name: 'Lycée Njanda',
    description: 'Anciens élèves',
    avatar: 'https://cdn/c.png',
    banner: null,
    isPrivate: false,
    deletedAt: null,
    createdBy: AWA,
    createdAt: new Date('2026-01-10T08:00:00.000Z'),
    updatedAt: new Date('2026-09-01T08:00:00.000Z'),
    creator: awa,
    ...over,
  });

  it('deletedAt posée ⇒ isActive dérivé false, compteurs par leftAt, select sans isActive', async () => {
    const prisma = makePrisma(ficheRow({ deletedAt: LEFT }));
    const app = await buildApp(prisma);

    const res = await app.inject({ method: 'GET', url: `/communities/${COMMUNITY}` });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).data.isActive).toBe(false);

    const select = prisma.community.findUnique.mock.calls[0][0].select as Json;
    expect(select.deletedAt).toBe(true);
    expect(Object.keys(select)).not.toContain('isActive');

    const countWheres = prisma.communityMember.count.mock.calls.map((call: unknown[]) => call[0].where as Json);
    expectUnsetOrNull(countWheres[0], 'leftAt');
    expectDateSet(countWheres[1], 'leftAt');
    await app.close();
  });

  it('deletedAt absente ⇒ isActive dérivé true', async () => {
    const row = ficheRow({});
    delete row.deletedAt;
    const prisma = makePrisma(row);
    const app = await buildApp(prisma);

    const res = await app.inject({ method: 'GET', url: `/communities/${COMMUNITY}` });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).data.isActive).toBe(true);
    await app.close();
  });
});
