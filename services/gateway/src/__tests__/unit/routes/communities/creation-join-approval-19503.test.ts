/**
 * `requiresJoinApproval` se pose à la CRÉATION de la communauté (#19503).
 *
 * La validation d'entrée existait déjà (update + `POST /communities/:id/join`
 * la transforme en demande), mais la porte de création ne la déclarait ni dans
 * le schéma Zod ni dans le schéma JSON : un client qui la posait à la création
 * la perdait en silence. Ce témoin traverse les DEUX portes réelles — aucune
 * surcharge de `CreateCommunitySchema`, sinon le défaut de schéma resterait
 * invisible — puis l'entrée : la communauté créée avec validation transforme
 * l'adhésion d'un arrivant en demande, sans créer d'appartenance.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

jest.mock('../../../../utils/sanitize.js', () => ({
  SecuritySanitizer: { sanitizeText: (s: string) => s, sanitizePlainText: (s: string) => s },
}));

jest.mock('../../../../services/community-member-broadcast', () => {
  const actual = jest.requireActual('../../../../services/community-member-broadcast') as Record<string, unknown>;
  return { ...actual, scheduleCommunityMemberBroadcastFrom: jest.fn() };
});

jest.mock('../../../../services/community-join-request-broadcast', () => {
  const actual = jest.requireActual('../../../../services/community-join-request-broadcast') as Record<string, unknown>;
  return { ...actual, scheduleCommunityJoinRequestedFrom: jest.fn() };
});

import { registerCoreRoutes } from '../../../../routes/communities/core';
import { registerMembershipRoutes } from '../../../../routes/communities/membership';

const CREATOR = '507f1f77bcf86cd799430011';
const ARRIVANT = '507f1f77bcf86cd799430022';
const COMM = '507f1f77bcf86cd799430033';
const REQUEST = '507f1f77bcf86cd799430044';

const engagement = { recordActivity: jest.fn<any>().mockResolvedValue(undefined) };

/**
 * Faux Prisma étatique : `create` écrit la ligne telle que la route la lui
 * donne (le défaut de colonne `false` s'applique quand la route omet le
 * champ), et `findFirst` relit cette ligne pour la porte d'entrée.
 */
function makePrisma() {
  const state: { createdData: Record<string, unknown> | null; joinRequestData: Record<string, unknown> | null } = {
    createdData: null,
    joinRequestData: null,
  };
  const prisma = {
    community: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
      create: jest.fn<any>(({ data }: any) => {
        state.createdData = data;
        const { members: _members, ...row } = data;
        return Promise.resolve({
          id: COMM,
          createdAt: new Date('2026-12-26T12:00:00Z'),
          updatedAt: new Date('2026-12-26T12:00:00Z'),
          // Défaut de colonne : absent de l'écriture = false.
          requiresJoinApproval: data.requiresJoinApproval ?? false,
          creator: { id: CREATOR, username: 'creator', displayName: 'Creator', avatar: null },
          _count: { members: 1, Conversation: 0 },
          ...row,
        });
      }),
      findFirst: jest.fn<any>().mockImplementation(() => Promise.resolve({
        id: COMM,
        isPrivate: state.createdData?.isPrivate ?? true,
        createdBy: CREATOR,
        requiresJoinApproval: state.createdData?.requiresJoinApproval ?? false,
        joinLinkPausedAt: null,
        members: [],
      })),
    },
    communityMember: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      create: jest.fn<any>().mockResolvedValue({ id: 'member-1' }),
    },
    communityJoinRequest: {
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      findFirst: jest.fn<any>().mockResolvedValue(null),
      create: jest.fn<any>(({ data }: any) => {
        state.joinRequestData = data;
        return Promise.resolve({ id: REQUEST });
      }),
      findMany: jest.fn<any>().mockResolvedValue([{ id: REQUEST }]),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
  };
  return { prisma: prisma as any, state };
}

async function build(userId: string): Promise<{ app: FastifyInstance; prisma: any; state: any }> {
  const { prisma, state } = makePrisma();
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (req: any) => {
    req.authContext = {
      isAuthenticated: true,
      userId,
      hasFullAccess: true,
      registeredUser: { id: userId, username: 'u', displayName: 'U', role: 'USER' },
    };
  });
  app.decorate('prisma', prisma);
  await app.register(registerCoreRoutes, { engagement } as any);
  await app.register(registerMembershipRoutes, { engagement } as any);
  await app.ready();
  return { app, prisma, state };
}

describe('POST /communities — requiresJoinApproval à la création (#19503)', () => {
  it('persiste requiresJoinApproval: true et le sert dans la réponse de création', async () => {
    const { app, prisma } = await build(CREATOR);
    const res = await app.inject({
      method: 'POST',
      url: '/communities',
      payload: { name: 'Communauté validée', isPrivate: false, requiresJoinApproval: true },
    });
    expect(res.statusCode).toBe(201);
    expect(prisma.community.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ requiresJoinApproval: true }) })
    );
    expect(res.json().data.requiresJoinApproval).toBe(true);
    await app.close();
  });

  it('absent = entrée directe : persisté false, servi false', async () => {
    const { app, prisma } = await build(CREATOR);
    const res = await app.inject({
      method: 'POST',
      url: '/communities',
      payload: { name: 'Communauté ouverte', isPrivate: false },
    });
    expect(res.statusCode).toBe(201);
    expect(prisma.community.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ requiresJoinApproval: false }) })
    );
    expect(res.json().data.requiresJoinApproval).toBe(false);
    await app.close();
  });

  it('une communauté créée avec validation transforme l\'entrée d\'un arrivant en demande, sans adhésion', async () => {
    const { app, prisma, state } = await build(CREATOR);
    const created = await app.inject({
      method: 'POST',
      url: '/communities',
      payload: { name: 'Communauté validée', isPrivate: false, requiresJoinApproval: true },
    });
    expect(created.statusCode).toBe(201);
    await app.close();

    // Même faux Prisma, autre appelant : l'arrivant lit la ligne écrite ci-dessus.
    const arriving = await build(ARRIVANT);
    arriving.prisma.community.findFirst = prisma.community.findFirst;
    arriving.prisma.communityMember = prisma.communityMember;
    arriving.prisma.communityJoinRequest = prisma.communityJoinRequest;
    const join = await arriving.app.inject({
      method: 'POST',
      url: `/communities/${COMM}/join`,
      payload: { acceptsPending: true },
    });
    expect(join.statusCode).toBe(202);
    expect(join.json().data).toEqual({ status: 'pending', requestId: REQUEST });
    expect(arriving.prisma.communityJoinRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ communityId: COMM, userId: ARRIVANT, status: 'pending' }) })
    );
    expect(arriving.prisma.communityMember.create).not.toHaveBeenCalled();
    expect(state.joinRequestData).toMatchObject({ communityId: COMM, userId: ARRIVANT, status: 'pending' });
    await arriving.app.close();
  });
});
