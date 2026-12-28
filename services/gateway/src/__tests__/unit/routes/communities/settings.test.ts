/**
 * Unit tests for communities settings routes (settings.ts)
 * Tests PUT /communities/:id and DELETE /communities/:id.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({
      info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn(),
    })),
  },
}));

jest.mock('../../../../utils/sanitize', () => ({
  SecuritySanitizer: {
    sanitizeText: jest.fn((text: string) => text),
    sanitizePlainText: jest.fn((text: string) => text),
  },
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { communityRoutes } from '../../../../routes/communities/index';
import { findFirstIn } from '../../../helpers/mongo-where';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = 'usr-settings-test-001';
const COMMUNITY_ID = 'comm-settings-001';

const mockUpdatedCommunity = {
  id: COMMUNITY_ID, name: 'Updated', identifier: 'mshy_updated',
  creator: { id: USER_ID, username: 'alice', displayName: 'Alice', avatar: null },
  _count: { members: 1, Conversation: 0 },
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makePrisma(overrides: Record<string, any> = {}) {
  return {
    community: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
      count: jest.fn<any>().mockResolvedValue(0),
      create: jest.fn<any>().mockResolvedValue({}),
      update: jest.fn<any>().mockResolvedValue(mockUpdatedCommunity),
      delete: jest.fn<any>().mockResolvedValue({}),
    },
    communityMember: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
      count: jest.fn<any>().mockResolvedValue(0),
      create: jest.fn<any>().mockResolvedValue({}),
      update: jest.fn<any>().mockResolvedValue({}),
      delete: jest.fn<any>().mockResolvedValue({}),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    conversation: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
      update: jest.fn<any>().mockResolvedValue({}),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    userCommunityPreferences: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    communityJoinRequest: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    conversationShare: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    messageAttachment: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
    },
    $transaction: jest.fn<any>().mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops)),
    user: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findFirst: jest.fn<any>().mockResolvedValue(null),
    },
    ...overrides,
  } as any;
}

async function buildApp(opts: {
  auth?: 'authenticated' | 'unauthenticated';
  prisma?: ReturnType<typeof makePrisma>;
} = {}): Promise<{ app: FastifyInstance; prisma: ReturnType<typeof makePrisma> }> {
  const { auth = 'authenticated', prisma = makePrisma() } = opts;

  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma);
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as any).authContext = auth === 'authenticated'
      ? { isAuthenticated: true, userId: USER_ID, registeredUser: { id: USER_ID } }
      : { isAuthenticated: false, registeredUser: null };
  });

  await app.register(communityRoutes);
  await app.ready();
  return { app, prisma };
}

// ─── PUT /communities/:id ─────────────────────────────────────────────────────

describe('PUT /communities/:id — unauthenticated', () => {
  it('returns 401', async () => {
    const { app } = await buildApp({ auth: 'unauthenticated' });
    const res = await app.inject({
      method: 'PUT', url: `/communities/${COMMUNITY_ID}`,
      payload: { name: 'New Name' },
    });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});

describe('PUT /communities/:id — community not found', () => {
  it('returns 404', async () => {
    const { app } = await buildApp();
    const res = await app.inject({
      method: 'PUT', url: `/communities/${COMMUNITY_ID}`,
      payload: { name: 'New Name' },
    });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('PUT /communities/:id — not the creator', () => {
  it('returns 403', async () => {
    const prisma = makePrisma();
    prisma.community.findFirst = jest.fn<any>().mockResolvedValue({
      id: COMMUNITY_ID, createdBy: 'other-creator', identifier: 'mshy_test',
    });
    const { app } = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PUT', url: `/communities/${COMMUNITY_ID}`,
      payload: { name: 'New Name' },
    });
    expect(res.statusCode).toBe(403);
    await app.close();
  });
});

describe('PUT /communities/:id — identifier conflict', () => {
  it('returns 409 when new identifier already taken', async () => {
    const prisma = makePrisma();
    prisma.community.findFirst = jest.fn<any>().mockResolvedValue({
      id: COMMUNITY_ID, createdBy: USER_ID, identifier: 'mshy_old',
    });
    prisma.community.findUnique = jest.fn<any>().mockResolvedValue({ id: 'other-comm' });
    const { app } = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PUT', url: `/communities/${COMMUNITY_ID}`,
      payload: { name: 'Test', identifier: 'taken' },
    });
    expect(res.statusCode).toBe(409);
    await app.close();
  });
});

describe('PUT /communities/:id — success', () => {
  it('returns 200 with updated community', async () => {
    const prisma = makePrisma();
    prisma.community.findFirst = jest.fn<any>().mockResolvedValue({
      id: COMMUNITY_ID, createdBy: USER_ID, identifier: 'mshy_test',
    });
    const { app } = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PUT', url: `/communities/${COMMUNITY_ID}`,
      payload: { name: 'New Name' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    await app.close();
  });

  it('updates identifier when new one provided (same identifier skips conflict check)', async () => {
    const prisma = makePrisma();
    prisma.community.findFirst = jest.fn<any>().mockResolvedValue({
      id: COMMUNITY_ID, createdBy: USER_ID, identifier: 'mshy_myname',
    });
    const { app } = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PUT', url: `/communities/${COMMUNITY_ID}`,
      payload: { name: 'MyName', identifier: 'myname' },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});

// ─── DELETE /communities/:id ──────────────────────────────────────────────────

describe('DELETE /communities/:id — unauthenticated', () => {
  it('returns 401', async () => {
    const { app } = await buildApp({ auth: 'unauthenticated' });
    const res = await app.inject({ method: 'DELETE', url: `/communities/${COMMUNITY_ID}` });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});

describe('DELETE /communities/:id — community not found', () => {
  it('returns 404', async () => {
    const { app } = await buildApp();
    const res = await app.inject({ method: 'DELETE', url: `/communities/${COMMUNITY_ID}` });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('DELETE /communities/:id — not the creator', () => {
  it('returns 403', async () => {
    const prisma = makePrisma();
    prisma.community.findFirst = jest.fn<any>().mockResolvedValue({
      id: COMMUNITY_ID, createdBy: 'other-creator',
    });
    const { app } = await buildApp({ prisma });
    const res = await app.inject({ method: 'DELETE', url: `/communities/${COMMUNITY_ID}` });
    expect(res.statusCode).toBe(403);
    await app.close();
  });
});

describe('DELETE /communities/:id — success', () => {
  it('returns 200 on successful deletion', async () => {
    const prisma = makePrisma();
    prisma.community.findFirst = jest.fn<any>().mockResolvedValue({
      id: COMMUNITY_ID, createdBy: USER_ID,
    });
    const { app } = await buildApp({ prisma });
    const res = await app.inject({ method: 'DELETE', url: `/communities/${COMMUNITY_ID}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    await app.close();
  });
});

describe('DELETE /communities/:id — DB error', () => {
  it('returns 500 on DB error', async () => {
    const prisma = makePrisma();
    prisma.community.findFirst = jest.fn<any>().mockResolvedValue({
      id: COMMUNITY_ID, createdBy: USER_ID,
    });
    prisma.$transaction = jest.fn<any>().mockRejectedValue(new Error('db crash'));
    const { app } = await buildApp({ prisma });
    const res = await app.inject({ method: 'DELETE', url: `/communities/${COMMUNITY_ID}` });
    expect(res.statusCode).toBe(500);
    await app.close();
  });
});

// ─── #16788 — l'avatar et la bannière suivent la loi des images d'identité ────

describe('PUT /communities/:id — avatar et bannière (#16788)', () => {
  const creatorPrisma = () => {
    const prisma = makePrisma();
    prisma.community.findFirst = jest.fn<any>().mockResolvedValue({
      id: COMMUNITY_ID, createdBy: USER_ID, identifier: 'mshy_test', isPrivate: false,
    });
    return prisma;
  };

  it.each([
    ['le chemin de stockage que rend un téléversement', '2026/11/65f0c0ffee/community_avatar.webp'],
    ['une adresse https', 'https://gate.meeshy.me/api/v1/attachments/file/2026/11/a.webp'],
    ["un chemin d'API", '/api/v1/attachments/file/2026/11/a.webp'],
  ])('accepte %s et l\'écrit', async (_label, url) => {
    const prisma = creatorPrisma();
    prisma.messageAttachment.findFirst = jest.fn<any>().mockResolvedValue({ id: 'att-own' });
    const { app } = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PUT', url: `/communities/${COMMUNITY_ID}`,
      payload: { avatar: url, banner: url },
    });
    expect(res.statusCode).toBe(200);
    expect(prisma.community.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ avatar: url, banner: url }) }),
    );
    await app.close();
  });

  it.each([
    ['javascript:', 'javascript:alert(document.cookie)'],
    ['data:', 'data:image/png;base64,iVBORw0KGgo='],
    ['un autre schéma', 'ftp://exemple.org/a.png'],
    ['un chemin protocole-relatif', '//evil.example/a.png'],
    ['une remontée de dossier', '2026/../../etc/passwd'],
    ["une remontée de dossier derrière /api/ (#16810)", '/api/../../etc/passwd'],
    ['une remontée encodée dans la clé du flux (#16810)', '/api/v1/attachments/file/2026%2F..%2F..%2Fetc%2Fpasswd'],
    ["une autre route de l'API (#16810)", '/api/v1/auth/logout'],
  ])('refuse %s en 400 INVALID_COMMUNITY sans rien écrire', async (_label, url) => {
    for (const field of ['avatar', 'banner'] as const) {
      const prisma = creatorPrisma();
      const { app } = await buildApp({ prisma });
      const res = await app.inject({
        method: 'PUT', url: `/communities/${COMMUNITY_ID}`,
        payload: { [field]: url },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('INVALID_COMMUNITY');
      expect(prisma.community.update).not.toHaveBeenCalled();
      await app.close();
    }
  });
});

// ─── #16811 — une image d'identité ne désigne qu'un fichier de l'appelant ─────

describe("PUT /communities/:id — l'image désigne un fichier du créateur (#16811)", () => {
  const OWN = '2026/11/usr-settings-test-001/community_avatar.webp';
  const FOREIGN = '2026/11/usr-autre/photo_privee.jpg';

  const creatorPrisma = (stored: { avatar?: string | null; banner?: string | null } = {}) => {
    const prisma = makePrisma();
    prisma.community.findFirst = jest.fn<any>().mockResolvedValue({
      id: COMMUNITY_ID, createdBy: USER_ID, identifier: 'mshy_test', isPrivate: false,
      avatar: stored.avatar ?? null, banner: stored.banner ?? null,
    });
    // #20113 — le double APPLIQUE le `where` à des LIGNES. Il affirmait
    // `where.uploadedBy === USER_ID && where.OR.some(…)`, donc il encodait la
    // forme de la requête et sa propre copie de la condition : il rendait vrai
    // ce que l'appelant lui demandait, et un changement d'espace de clés ne
    // pouvait pas s'y voir.
    prisma.messageAttachment.findFirst = jest.fn<any>(findFirstIn([
      { id: 'att-own', uploadedBy: USER_ID, mimeType: 'image/webp', filePath: OWN, fileUrl: OWN },
    ]));
    return prisma;
  };

  it.each([
    ['le chemin de stockage', FOREIGN],
    ['la route de flux', `/api/v1/attachments/file/${encodeURIComponent(FOREIGN)}`],
    ['une adresse absolue de la route de flux', `https://gate.meeshy.me/api/v1/attachments/file/${FOREIGN}`],
  ])("refuse le fichier d'un autre (%s) en 400 IDENTITY_IMAGE_NOT_OWNED sans rien écrire", async (_label, url) => {
    for (const field of ['avatar', 'banner'] as const) {
      const prisma = creatorPrisma();
      const { app } = await buildApp({ prisma });
      const res = await app.inject({ method: 'PUT', url: `/communities/${COMMUNITY_ID}`, payload: { [field]: url } });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('IDENTITY_IMAGE_NOT_OWNED');
      expect(prisma.community.update).not.toHaveBeenCalled();
      await app.close();
    }
  });

  it("cherche le fichier parmi les images TÉLÉVERSÉES PAR L'APPELANT", async () => {
    const prisma = creatorPrisma();
    const { app } = await buildApp({ prisma });
    const res = await app.inject({ method: 'PUT', url: `/communities/${COMMUNITY_ID}`, payload: { avatar: OWN } });
    expect(res.statusCode).toBe(200);
    expect(prisma.messageAttachment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ uploadedBy: USER_ID, mimeType: { startsWith: 'image/' } }),
      }),
    );
    expect(prisma.community.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ avatar: OWN }) }),
    );
    await app.close();
  });

  it('accepte la valeur DÉJÀ posée, même venue de qui que ce soit (rétrocompatible)', async () => {
    const prisma = creatorPrisma({ avatar: FOREIGN, banner: FOREIGN });
    const { app } = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PUT', url: `/communities/${COMMUNITY_ID}`, payload: { name: 'Nouveau nom', avatar: FOREIGN, banner: FOREIGN },
    });
    expect(res.statusCode).toBe(200);
    expect(prisma.messageAttachment.findFirst).not.toHaveBeenCalled();
    await app.close();
  });

  it.each([
    ['un hôte tiers', 'https://cdn.example.com/a.png'],
    ['son propre fichier servi par un hôte tiers', `https://evil.test/api/v1/attachments/file/${encodeURIComponent(OWN)}`],
  ])("refuse %s (#16809) en 400 IDENTITY_IMAGE_NOT_OWNED sans rien écrire", async (_label, url) => {
    for (const field of ['avatar', 'banner'] as const) {
      const prisma = creatorPrisma();
      const { app } = await buildApp({ prisma });
      const res = await app.inject({ method: 'PUT', url: `/communities/${COMMUNITY_ID}`, payload: { [field]: url } });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('IDENTITY_IMAGE_NOT_OWNED');
      expect(prisma.messageAttachment.findFirst).not.toHaveBeenCalled();
      expect(prisma.community.update).not.toHaveBeenCalled();
      await app.close();
    }
  });

  it("garde une bannière tierce DÉJÀ posée quand on change le nom (lecture tolérante, #16809)", async () => {
    const prisma = creatorPrisma({ banner: 'https://cdn.example.com/b.png' });
    const { app } = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PUT', url: `/communities/${COMMUNITY_ID}`, payload: { name: 'Nouveau nom', banner: 'https://cdn.example.com/b.png' },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('répond 500 sans rien écrire quand la lecture du fichier échoue', async () => {
    const prisma = creatorPrisma();
    prisma.messageAttachment.findFirst = jest.fn<any>().mockRejectedValue(new Error('db down'));
    const { app } = await buildApp({ prisma });
    const res = await app.inject({ method: 'PUT', url: `/communities/${COMMUNITY_ID}`, payload: { avatar: OWN } });
    expect(res.statusCode).toBe(500);
    expect(prisma.community.update).not.toHaveBeenCalled();
    await app.close();
  });
});
