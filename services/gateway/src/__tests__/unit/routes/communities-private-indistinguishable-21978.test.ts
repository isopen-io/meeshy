/**
 * #21978 — Une communauté PRIVÉE n'existe pas pour qui n'y est pas.
 *
 * Un identifiant inventé rend 404 ; une communauté privée rendait 403 à un
 * non-membre sur le détail, ses salons, ses membres, l'entrée, l'invitation,
 * les réglages et la gestion des membres. L'écart était un ORACLE
 * d'existence : il suffisait d'essayer un identifiant pour savoir qu'une
 * communauté privée vivait derrière.
 *
 * Le témoin compare, route par route, la réponse ENTIÈRE (statut ET corps)
 * servie à un étranger pour la communauté privée et pour un identifiant
 * inventé : deux réponses qui diffèrent d'un seul octet sont encore un oracle.
 * Ses miroirs prouvent que la garde n'est pas trop large : un membre de la
 * communauté privée garde son refus explicite (il sait qu'elle existe), et une
 * communauté PUBLIQUE garde le sien (son existence n'est pas un secret).
 *
 * Le double Prisma HONORE les `where` posés sur la relation `members` : la
 * décision « membre » vit dans ce `where`, un double qui l'ignorerait ne
 * prouverait rien.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

import { activeMembers } from '../../../services/community-activity-reads';
import { matchesMongoWhere } from '../../helpers/mongo-where';
import { registerCoreRoutes } from '../../../routes/communities/core';
import { registerMemberRoutes } from '../../../routes/communities/members';
import { registerMembershipRoutes } from '../../../routes/communities/membership';
import { registerSettingsRoutes } from '../../../routes/communities/settings';

const OWNER = '507f1f77bcf86cd799430101';
const MEMBER = '507f1f77bcf86cd799430102';
const STRANGER = '507f1f77bcf86cd799430103';
const FORMER = '507f1f77bcf86cd799430104';
const TARGET = '507f1f77bcf86cd799430105';

const PRIVATE = '507f1f77bcf86cd799430201';
const PUBLIC = '507f1f77bcf86cd799430202';
const INVENTED = '507f1f77bcf86cd799430299';
const CONVERSATION = '507f1f77bcf86cd799430301';

type Row = Record<string, unknown>;
const LEFT = new Date('2026-11-01T00:00:00Z');
type Membership = { readonly id: string; readonly communityId: string; readonly userId: string; readonly role: string; readonly leftAt: Date | null };

const communityRow = (id: string, isPrivate: boolean): Row => ({
  id,
  identifier: `mshy_${id.slice(-4)}`,
  name: 'Le cercle',
  description: null,
  avatar: null,
  banner: null,
  isPrivate,
  isActive: true,
  deletedAt: null,
  requiresJoinApproval: false,
  joinLinkPausedAt: null,
  createdBy: OWNER,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  creator: { id: OWNER, username: 'owner', displayName: 'Owner', avatar: null },
  _count: { members: 2, Conversation: 0 },
});

const COMMUNITIES: readonly Row[] = [communityRow(PRIVATE, true), communityRow(PUBLIC, false)];

const MEMBERSHIPS: readonly Membership[] = [PRIVATE, PUBLIC].flatMap((communityId, index) => [
  { id: `m${index}1`, communityId, userId: OWNER, role: 'admin', leftAt: null },
  { id: `m${index}2`, communityId, userId: MEMBER, role: 'member', leftAt: null },
  { id: `m${index}3`, communityId, userId: FORMER, role: 'admin', leftAt: LEFT },
]);

const isObject = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);

const scalarMatch = (row: Row, where: unknown): boolean =>
  !isObject(where) || matchesMongoWhere(row, where);

const membersOf = (communityId: string, shape: unknown): Membership[] => {
  const where = isObject(shape) ? shape.where : undefined;
  const take = isObject(shape) && typeof shape.take === 'number' ? shape.take : undefined;
  const rows = MEMBERSHIPS.filter((m) => m.communityId === communityId && scalarMatch(m as unknown as Row, where));
  return take === undefined ? rows : rows.slice(0, take);
};

function findCommunity(args: unknown): Row | null {
  const query = isObject(args) ? args : {};
  const row = COMMUNITIES.find((candidate) => scalarMatch(candidate, query.where));
  if (!row) return null;
  const shape = (isObject(query.select) ? query.select : isObject(query.include) ? query.include : {}) as Row;
  return { ...row, members: membersOf(row.id as string, shape.members) };
}

function buildPrisma() {
  const unexpected = (name: string) => jest.fn(async () => {
    throw new Error(`lecture inattendue : ${name}`);
  });
  return {
    community: {
      findFirst: jest.fn(async (args: unknown) => findCommunity(args)),
      findUnique: unexpected('community.findUnique'),
      update: unexpected('community.update'),
    },
    communityMember: {
      findFirst: jest.fn(async (args: unknown) => {
        const where = isObject(args) && isObject(args.where) ? args.where : {};
        return MEMBERSHIPS.find((m) => scalarMatch(m as unknown as Row, where)) ?? null;
      }),
      findMany: unexpected('communityMember.findMany'),
      update: unexpected('communityMember.update'),
      // Le départ écrit sous condition : pour un étranger, l'écriture ne touche aucune ligne.
      updateMany: jest.fn(async (args: unknown) => {
        const where = isObject(args) && isObject(args.where) ? args.where : {};
        const touched = MEMBERSHIPS.filter((m) => scalarMatch(m as unknown as Row, where)).length;
        if (touched > 0) throw new Error('écriture inattendue : communityMember.updateMany');
        return { count: 0 };
      }),
      create: unexpected('communityMember.create'),
    },
    conversation: { findFirst: unexpected('conversation.findFirst'), findMany: unexpected('conversation.findMany'), update: unexpected('conversation.update') },
    user: { findFirst: unexpected('user.findFirst'), findUnique: unexpected('user.findUnique') },
  };
}

async function build(viewerId: string): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (request: unknown) => {
    (request as { authContext: unknown }).authContext = {
      isAuthenticated: true,
      userId: viewerId,
      registeredUser: { id: viewerId, role: 'USER' },
    };
  });
  app.decorate('prisma', buildPrisma() as never);
  await app.register(registerCoreRoutes);
  await app.register(registerMemberRoutes);
  await app.register(registerMembershipRoutes);
  await app.register(registerSettingsRoutes);
  await app.ready();
  return app;
}

type Gesture = {
  readonly name: string;
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly url: (communityId: string) => string;
  readonly payload?: Row;
};

const GESTURES: readonly Gesture[] = [
  { name: 'lire le détail', method: 'GET', url: (id) => `/communities/${id}` },
  { name: 'lire les salons', method: 'GET', url: (id) => `/communities/${id}/conversations` },
  { name: 'lire les membres', method: 'GET', url: (id) => `/communities/${id}/members` },
  { name: 'rejoindre', method: 'POST', url: (id) => `/communities/${id}/join`, payload: {} },
  { name: 'quitter', method: 'POST', url: (id) => `/communities/${id}/leave` },
  { name: 'inviter', method: 'POST', url: (id) => `/communities/${id}/invite`, payload: { userId: TARGET } },
  { name: 'ajouter un membre', method: 'POST', url: (id) => `/communities/${id}/members`, payload: { userId: TARGET } },
  { name: 'changer un rôle', method: 'PATCH', url: (id) => `/communities/${id}/members/${MEMBER}/role`, payload: { role: 'moderator' } },
  { name: 'retirer un membre', method: 'DELETE', url: (id) => `/communities/${id}/members/${MEMBER}` },
  { name: 'régler la communauté', method: 'PUT', url: (id) => `/communities/${id}`, payload: { name: 'Renommée' } },
  { name: 'supprimer la communauté', method: 'DELETE', url: (id) => `/communities/${id}` },
  { name: 'y rattacher un salon', method: 'POST', url: (id) => `/communities/${id}/conversations/${CONVERSATION}` },
];

const inject = (app: FastifyInstance, gesture: Gesture, communityId: string) =>
  app.inject({ method: gesture.method, url: gesture.url(communityId), ...(gesture.payload ? { payload: gesture.payload } : {}) });

const answer = (response: { statusCode: number; body: string }) => ({ status: response.statusCode, body: JSON.parse(response.body) as unknown });

describe('#21978 — une communauté privée répond à un étranger comme un identifiant inventé', () => {
  it.each(GESTURES.map((gesture) => [gesture.name, gesture] as const))('%s : même statut, même corps', async (_name, gesture) => {
    const app = await build(STRANGER);

    const forPrivate = answer(await inject(app, gesture, PRIVATE));
    const forInvented = answer(await inject(app, gesture, INVENTED));

    expect(forInvented.status).toBe(404);
    expect(forPrivate).toEqual(forInvented);
    await app.close();
  });

  it.each(GESTURES.map((gesture) => [gesture.name, gesture] as const))('%s : un ANCIEN membre est un étranger', async (_name, gesture) => {
    const app = await build(FORMER);

    const forPrivate = answer(await inject(app, gesture, PRIVATE));
    const forInvented = answer(await inject(app, gesture, INVENTED));

    expect(forPrivate).toEqual(forInvented);
    await app.close();
  });
});

describe('#21978 — miroirs : la garde ne cache rien à qui sait', () => {
  const explicitRefusals: readonly (readonly [string, string, number])[] = [
    ['rejoindre', MEMBER, 403],
    ['inviter', MEMBER, 403],
    ['ajouter un membre', MEMBER, 403],
    ['changer un rôle', MEMBER, 403],
    ['retirer un membre', MEMBER, 403],
    ['régler la communauté', MEMBER, 403],
    ['supprimer la communauté', MEMBER, 403],
    ['y rattacher un salon', MEMBER, 403],
  ];

  it.each(explicitRefusals)('un membre de la communauté privée qui veut « %s » garde son refus explicite', async (name, viewer, status) => {
    const gesture = GESTURES.find((candidate) => candidate.name === name)!;
    const app = await build(viewer);

    const response = await inject(app, gesture, PRIVATE);

    expect(response.statusCode).toBe(status);
    await app.close();
  });

  it.each([
    ['inviter', 403],
    ['ajouter un membre', 403],
    ['changer un rôle', 403],
    ['retirer un membre', 403],
    ['régler la communauté', 403],
    ['supprimer la communauté', 403],
    ['y rattacher un salon', 403],
  ] as const)('une communauté PUBLIQUE garde son refus explicite à un étranger qui veut « %s »', async (name, status) => {
    const gesture = GESTURES.find((candidate) => candidate.name === name)!;
    const app = await build(STRANGER);

    const response = await inject(app, gesture, PUBLIC);

    expect(response.statusCode).toBe(status);
    await app.close();
  });
});

describe('#21978 — la garde ne lit que la ligne du LECTEUR', () => {
  it('lire les membres : la garde demande la seule ligne active du lecteur, jamais toute la communauté', async () => {
    const app = await build(STRANGER);
    const prisma = (app as unknown as { prisma: ReturnType<typeof buildPrisma> }).prisma;

    await app.inject({ method: 'GET', url: `/communities/${PRIVATE}/members` });

    const args = prisma.community.findFirst.mock.calls[0]?.[0] as { select: { members: Row } };
    expect(args.select.members.where).toEqual({ userId: STRANGER, ...activeMembers });
    expect(args.select.members.take).toBe(1);
    await app.close();
  });
});
