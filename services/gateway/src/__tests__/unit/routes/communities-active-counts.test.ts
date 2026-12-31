/**
 * #16603 — « membre » veut dire ligne ACTIVE, et le compteur compte les seuls
 * actifs, sur les routes VOISINES de `core.ts` aussi.
 *
 * La recherche publique, la mise à jour des réglages et le tableau de bord
 * (`GET /users/me/dashboard-stats`) comptaient les partis, trouvaient une
 * communauté par le nom d'un ANCIEN membre, et le tableau de bord rendait à un
 * ancien membre le nom, la description et l'avatar d'une communauté PRIVÉE
 * quittée, avec cinq de ses membres.
 *
 * Ces gardes vivent dans le `where` remis à Prisma : le témoin lit ce `where`
 * (un double qui l'ignorerait attesterait un résultat qu'on lui a dicté).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

jest.mock('../../../utils/logger', () => ({ logError: jest.fn() }));

jest.mock('../../../utils/sanitize', () => ({
  SecuritySanitizer: { sanitizeText: jest.fn((text: string) => text), sanitizePlainText: jest.fn((text: string) => text) },
}));

import { activeMembers, openCommunities } from '../../../services/community-activity-reads';
import { activeMembersAsked } from '../../helpers/community-activity-asked';
import { registerSearchRoutes } from '../../../routes/communities/search';
import { registerSettingsRoutes } from '../../../routes/communities/settings';
import { getDashboardStats } from '../../../routes/users/preferences';
import { communitySearchTables } from '../../helpers/community-search-tables';
import { idAmong } from '../../../services/conversations/memberConversations';
import { COMMUNITY_ACTIVE_COUNTS } from '../../../routes/communities/serialization';

const USER = '507f1f77bcf86cd799430011';
const COMMUNITY = '507f1f77bcf86cd799430021';

type Row = Record<string, unknown>;

const communityRow = (): Row => ({
  id: COMMUNITY,
  identifier: 'mshy_c',
  name: 'C',
  description: null,
  avatar: null,
  isPrivate: false,
  isActive: true,
  createdBy: USER,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  creator: { id: USER, username: 'u', displayName: 'U', avatar: null },
  members: [],
  _count: { members: 1, Conversation: 0 },
});

function makePrisma() {
  return {
    community: {
      findMany: jest.fn<any>().mockResolvedValue([communityRow()]),
      count: jest.fn<any>().mockResolvedValue(1),
      findFirst: jest.fn<any>().mockResolvedValue({ createdBy: USER, identifier: 'mshy_c' }),
      findUnique: jest.fn<any>().mockResolvedValue(null),
      update: jest.fn<any>().mockResolvedValue(communityRow()),
    },
    communityMember: { count: jest.fn<any>().mockResolvedValue(0), findMany: jest.fn<any>().mockResolvedValue([]) },
    conversation: { findMany: jest.fn<any>().mockResolvedValue([]) },
    message: { count: jest.fn<any>().mockResolvedValue(0), findFirst: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    participant: { count: jest.fn<any>().mockResolvedValue(0), findMany: jest.fn<any>().mockResolvedValue([]) },
    userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
    userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
    conversationShareLink: {
      count: jest.fn<any>().mockResolvedValue(0),
      findMany: jest.fn<any>().mockResolvedValue([]),
      findUnique: jest.fn<any>().mockResolvedValue(null),
    },
    user: { findMany: jest.fn<any>().mockResolvedValue([]) },
  } as any;
}

async function build(register: (app: FastifyInstance) => Promise<void> | void) {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const prisma = makePrisma();
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as any).authContext = {
      isAuthenticated: true,
      userId: USER,
      hasFullAccess: true,
      registeredUser: { id: USER, username: 'u', displayName: 'U', role: 'USER' },
    };
  });
  app.decorate('prisma', prisma);
  await register(app);
  await app.ready();
  return { app, prisma };
}

const firstArg = (fn: jest.Mock<any>): Row => (fn.mock.calls[0] as Row[])[0];

describe('GET /communities/search', () => {
  const search = async () => {
    const tables = communitySearchTables([{ ...communityRow(), id: COMMUNITY, _count: { members: 3, Conversation: 2 } }]);
    tables.user.findMany.mockResolvedValueOnce([{ id: USER }]);
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('authenticate', async () => undefined);
    app.decorate('prisma', tables as any);
    await registerSearchRoutes(app);
    const body = (await app.inject({ method: 'GET', url: '/communities/search?q=abc' })).json();
    await app.close();
    return { tables, body };
  };

  it('compte les seuls membres actifs et les seuls salons actifs', async () => {
    const { tables, body } = await search();

    expect(body.data[0]).toMatchObject({ memberCount: 3, conversationCount: 2 });
    const page = { communityId: { in: [COMMUNITY] } };
    expect(tables.communityMember.groupBy).toHaveBeenLastCalledWith(expect.objectContaining({ where: { ...page, ...activeMembers } }));
    expect(tables.conversation.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: { ...page, isActive: true } }));
  });

  it('ne trouve plus une communauté par le nom d’un ANCIEN membre', async () => {
    const { tables } = await search();

    expect(tables.communityMember.groupBy).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: { userId: { in: [USER] }, ...activeMembers } }));
  });
});

describe('PUT /communities/:id', () => {
  it('rend un compteur des seuls membres actifs', async () => {
    const { app, prisma } = await build(registerSettingsRoutes);
    await app.inject({ method: 'PUT', url: `/communities/${COMMUNITY}`, payload: { name: 'Nouveau nom' } });

    expect((firstArg(prisma.community.update).include as Row)._count).toEqual({ select: COMMUNITY_ACTIVE_COUNTS });
    await app.close();
  });
});

describe('GET /users/me/dashboard-stats', () => {
  it('ne rend plus une communauté quittée, ni ses membres partis, et compte les actifs', async () => {
    const { app, prisma } = await build(getDashboardStats);
    prisma.communityMember.findMany.mockImplementation(async ({ where }: { where: Row }) =>
      where.userId === USER && activeMembersAsked(where) ? [{ communityId: COMMUNITY }] : [{ communityId: COMMUNITY }, { communityId: 'quittée' }]);
    const response = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.stats.totalCommunities).toBe(1);
    const args = firstArg(prisma.community.findMany);
    // #26931 — ouvertes seulement : le `where` étale la seule source
    // `openCommunities` (`deletedAt` nul ou absent), pour la liste comme
    // pour le compte ; une communauté fermée n'est ni montrée ni comptée.
    expect(args.where).toEqual({ id: idAmong([COMMUNITY]), ...openCommunities });
    expect(firstArg(prisma.community.count).where).toEqual(args.where);
    expect((args.select as Row).members).toBeUndefined();
    expect((args.select as Row)._count).toEqual({ select: { members: COMMUNITY_ACTIVE_COUNTS.members } });
    await app.close();
  });
});
