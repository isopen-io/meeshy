/**
 * Unit tests for categories routes (routes/me/preferences/categories.ts)
 * Tests all 6 routes using Fastify inject pattern with mocked dependencies.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('../../../../../utils/logger', () => ({
  logError: jest.fn(),
}));

jest.mock('../../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({
      info: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    })),
  },
}));

jest.mock('../../../../../utils/socket-broadcast', () => ({
  broadcastToUser: jest.fn(),
}));

jest.mock('@meeshy/shared/types/api-schemas', () => ({
  errorResponseSchema: {
    type: 'object',
    properties: { success: { type: 'boolean' }, error: { type: 'string' } },
  },
}));

// Pas de double de `@meeshy/shared/types/socketio-events` : le module n'expose
// que des CONSTANTES pures, et une liste recopiée à la main rend `undefined`
// tout nom d'événement qu'elle a oublié — dont `USER_PREFERENCES_UPDATED`, que
// le détachement diffuse depuis le cycle 129.

// ─── Import after mocks ───────────────────────────────────────────────────────

import { categoriesRoutes } from '../../../../../routes/me/preferences/categories';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const USER_ID = 'usr-cat-test-00001';
const CATEGORY_ID = '68b000000000000000000001';
const OTHER_CATEGORY_ID = '68b000000000000000000002';
const UNKNOWN_CATEGORY_ID = '68b0000000000000000000ff';

const now = new Date('2024-01-15T12:00:00Z');

const makeCategoryRow = (overrides = {}) => ({
  id: CATEGORY_ID,
  userId: USER_ID,
  name: 'Work',
  color: '#3B82F6',
  icon: 'briefcase',
  order: 0,
  isExpanded: true,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

function makePrisma(overrides: Record<string, unknown> = {}) {
  return {
    userConversationCategory: {
      findMany: jest.fn<any>().mockResolvedValue([makeCategoryRow()]),
      count: jest.fn<any>().mockResolvedValue(1),
      findFirst: jest.fn<any>().mockResolvedValue(makeCategoryRow()),
      create: jest.fn<any>().mockResolvedValue(makeCategoryRow()),
      update: jest.fn<any>().mockResolvedValue(makeCategoryRow({ name: 'Updated' })),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      delete: jest.fn<any>().mockResolvedValue({}),
    },
    // `categoryId` est une colonne de `UserConversationPreferences` — le
    // magasin clé/valeur `ConversationPreference` ne la porte pas, et le double
    // qui l'acceptait cachait une route morte (cycle 129).
    userConversationPreferences: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    $transaction: jest.fn<any>().mockResolvedValue([]),
    ...overrides,
  } as any;
}

type AuthMode = 'authenticated' | 'unauthenticated';

async function buildApp(opts: {
  prisma?: ReturnType<typeof makePrisma>;
  auth?: AuthMode;
} = {}): Promise<FastifyInstance> {
  const { prisma = makePrisma(), auth = 'authenticated' } = opts;

  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma);

  // Le hook d'auth vit chez le PARENT en production
  // (routes/me/preferences/index.ts) — categoriesRoutes n'en pose plus le
  // sien depuis #4182 critère 4 (il tournait deux fois par requête). On le
  // reproduit ici, au même niveau, avant l'enregistrement du plugin.
  app.addHook('preHandler', async (req: FastifyRequest) => {
    if (auth === 'authenticated') {
      (req as any).auth = { userId: USER_ID, isAuthenticated: true };
    } else {
      (req as any).auth = { isAuthenticated: false };
    }
  });

  await app.register(categoriesRoutes);
  await app.ready();
  return app;
}

// ─── GET / ────────────────────────────────────────────────────────────────────

describe('GET / — list categories', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp(); });
  afterAll(() => app.close());
  beforeEach(() => jest.clearAllMocks());

  it('returns 200 with paginated categories', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
  });
});

describe('GET / — unauthenticated', () => {
  it('returns 401 when userId is missing', async () => {
    const app = await buildApp({ auth: 'unauthenticated' });
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});

describe('GET / — db error', () => {
  it('returns 500 on database error', async () => {
    const prisma = makePrisma();
    prisma.userConversationCategory.findMany = jest.fn<any>().mockRejectedValue(new Error('db error'));
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(500);
    await app.close();
  });
});

// ─── GET /:categoryId ────────────────────────────────────────────────────────

describe('GET /:categoryId — get specific category', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp(); });
  afterAll(() => app.close());

  it('returns 200 with the category', async () => {
    const res = await app.inject({ method: 'GET', url: `/${CATEGORY_ID}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
  });

  it('returns 401 when unauthenticated', async () => {
    const anonApp = await buildApp({ auth: 'unauthenticated' });
    const res = await anonApp.inject({ method: 'GET', url: `/${CATEGORY_ID}` });
    expect(res.statusCode).toBe(401);
    await anonApp.close();
  });

  it('returns 404 when category does not exist', async () => {
    const prisma = makePrisma();
    prisma.userConversationCategory.findFirst = jest.fn<any>().mockResolvedValue(null);
    const notFoundApp = await buildApp({ prisma });
    const res = await notFoundApp.inject({ method: 'GET', url: `/${UNKNOWN_CATEGORY_ID}` });
    expect(res.statusCode).toBe(404);
    await notFoundApp.close();
  });

  it('returns 500 on DB error', async () => {
    const prisma = makePrisma();
    prisma.userConversationCategory.findFirst = jest.fn<any>().mockRejectedValue(new Error('db error'));
    const errApp = await buildApp({ prisma });
    const res = await errApp.inject({ method: 'GET', url: `/${CATEGORY_ID}` });
    expect(res.statusCode).toBe(500);
    await errApp.close();
  });
});

// ─── POST / — create ─────────────────────────────────────────────────────────

describe('POST / — create category', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp(); });
  afterAll(() => app.close());

  it('returns 200 and creates the category', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/',
      headers: { 'content-type': 'application/json' },
      payload: { name: 'Work', color: '#3B82F6', icon: 'briefcase' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
  });

  it('auto-assigns order when not specified', async () => {
    const prisma = makePrisma();
    prisma.userConversationCategory.findFirst = jest.fn<any>().mockResolvedValue({ order: 5 });
    const noOrderApp = await buildApp({ prisma });
    const res = await noOrderApp.inject({
      method: 'POST',
      url: '/',
      headers: { 'content-type': 'application/json' },
      payload: { name: 'Personal' },
    });
    expect(res.statusCode).toBe(200);
    expect(prisma.userConversationCategory.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ order: 6 }) })
    );
    await noOrderApp.close();
  });

  it('assigns order 0 when no categories exist', async () => {
    const prisma = makePrisma();
    prisma.userConversationCategory.findFirst = jest.fn<any>().mockResolvedValue(null);
    const emptyApp = await buildApp({ prisma });
    const res = await emptyApp.inject({
      method: 'POST',
      url: '/',
      headers: { 'content-type': 'application/json' },
      payload: { name: 'First' },
    });
    expect(res.statusCode).toBe(200);
    expect(prisma.userConversationCategory.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ order: 0 }) })
    );
    await emptyApp.close();
  });

  it('returns 401 when unauthenticated', async () => {
    const anonApp = await buildApp({ auth: 'unauthenticated' });
    const res = await anonApp.inject({
      method: 'POST',
      url: '/',
      headers: { 'content-type': 'application/json' },
      payload: { name: 'Test' },
    });
    expect(res.statusCode).toBe(401);
    await anonApp.close();
  });

  it('returns 400 when name is empty', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/',
      headers: { 'content-type': 'application/json' },
      payload: { name: '   ' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 500 on DB error', async () => {
    const prisma = makePrisma();
    prisma.userConversationCategory.create = jest.fn<any>().mockRejectedValue(new Error('db error'));
    const errApp = await buildApp({ prisma });
    const res = await errApp.inject({
      method: 'POST',
      url: '/',
      headers: { 'content-type': 'application/json' },
      payload: { name: 'Work' },
    });
    expect(res.statusCode).toBe(500);
    await errApp.close();
  });
});

// ─── PATCH /:categoryId — update ─────────────────────────────────────────────

describe('PATCH /:categoryId — update category', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp(); });
  afterAll(() => app.close());

  it('returns 200 with updated category', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/${CATEGORY_ID}`,
      headers: { 'content-type': 'application/json' },
      payload: { name: 'Updated' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
  });

  it('returns 401 when unauthenticated', async () => {
    const anonApp = await buildApp({ auth: 'unauthenticated' });
    const res = await anonApp.inject({
      method: 'PATCH',
      url: `/${CATEGORY_ID}`,
      headers: { 'content-type': 'application/json' },
      payload: { name: 'Updated' },
    });
    expect(res.statusCode).toBe(401);
    await anonApp.close();
  });

  it('returns 404 when category does not exist', async () => {
    const prisma = makePrisma();
    prisma.userConversationCategory.findFirst = jest.fn<any>().mockResolvedValue(null);
    const notFoundApp = await buildApp({ prisma });
    const res = await notFoundApp.inject({
      method: 'PATCH',
      url: `/${UNKNOWN_CATEGORY_ID}`,
      headers: { 'content-type': 'application/json' },
      payload: { name: 'X' },
    });
    expect(res.statusCode).toBe(404);
    await notFoundApp.close();
  });

  it('returns 500 on DB error', async () => {
    const prisma = makePrisma();
    prisma.userConversationCategory.update = jest.fn<any>().mockRejectedValue(new Error('db error'));
    const errApp = await buildApp({ prisma });
    const res = await errApp.inject({
      method: 'PATCH',
      url: `/${CATEGORY_ID}`,
      headers: { 'content-type': 'application/json' },
      payload: { name: 'X' },
    });
    expect(res.statusCode).toBe(500);
    await errApp.close();
  });
});

// ─── DELETE /:categoryId ─────────────────────────────────────────────────────

describe('DELETE /:categoryId — delete category', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp(); });
  afterAll(() => app.close());

  it('returns 200 on successful deletion', async () => {
    const res = await app.inject({ method: 'DELETE', url: `/${CATEGORY_ID}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
  });

  it('returns 401 when unauthenticated', async () => {
    const anonApp = await buildApp({ auth: 'unauthenticated' });
    const res = await anonApp.inject({ method: 'DELETE', url: `/${CATEGORY_ID}` });
    expect(res.statusCode).toBe(401);
    await anonApp.close();
  });

  it('returns 404 when category does not exist', async () => {
    const prisma = makePrisma();
    prisma.userConversationCategory.findFirst = jest.fn<any>().mockResolvedValue(null);
    const notFoundApp = await buildApp({ prisma });
    const res = await notFoundApp.inject({ method: 'DELETE', url: `/${UNKNOWN_CATEGORY_ID}` });
    expect(res.statusCode).toBe(404);
    await notFoundApp.close();
  });

  // Le témoin d'erreur vise la méthode que le handler appelle VRAIMENT : celui
  // qui rejetait `$transaction` passait par le chemin nominal en croyant tenir
  // le chemin d'erreur depuis que le détachement ne s'y fait plus.
  it('returns 500 on DB error', async () => {
    const prisma = makePrisma();
    prisma.userConversationCategory.delete = jest.fn<any>().mockRejectedValue(new Error('delete error'));
    const errApp = await buildApp({ prisma });
    const res = await errApp.inject({ method: 'DELETE', url: `/${CATEGORY_ID}` });
    expect(res.statusCode).toBe(500);
    await errApp.close();
  });
});

// ─── POST /reorder ────────────────────────────────────────────────────────────

describe('POST /reorder — reorder categories', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp(); });
  afterAll(() => app.close());

  it('returns 200 on successful reorder', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/reorder',
      headers: { 'content-type': 'application/json' },
      payload: {
        updates: [
          { categoryId: CATEGORY_ID, order: 0 },
          { categoryId: OTHER_CATEGORY_ID, order: 1 },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
  });

  it('returns 401 when unauthenticated', async () => {
    const anonApp = await buildApp({ auth: 'unauthenticated' });
    const res = await anonApp.inject({
      method: 'POST',
      url: '/reorder',
      headers: { 'content-type': 'application/json' },
      payload: { updates: [{ categoryId: CATEGORY_ID, order: 0 }] },
    });
    expect(res.statusCode).toBe(401);
    await anonApp.close();
  });

  it('returns 500 on DB error', async () => {
    const prisma = makePrisma();
    prisma.userConversationCategory.updateMany = jest.fn<any>().mockRejectedValue(new Error('db error'));
    const errApp = await buildApp({ prisma });
    const res = await errApp.inject({
      method: 'POST',
      url: '/reorder',
      headers: { 'content-type': 'application/json' },
      payload: { updates: [{ categoryId: CATEGORY_ID, order: 0 }] },
    });
    expect(res.statusCode).toBe(500);
    await errApp.close();
  });
});

// ─── Une demande mal formée est une erreur de l'appelant ──────────────────────

describe('une demande mal formée ne devient jamais une erreur du serveur', () => {
  const send = async (prisma: ReturnType<typeof makePrisma>, method: 'GET' | 'PATCH' | 'DELETE' | 'POST', url: string, payload?: object) => {
    const app = await buildApp({ prisma });
    const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
    await app.close();
    return res;
  };
  // Ce que la base répond à un identifiant qui n'en est pas un, ou à un `null` sur une colonne requise.
  const strictPrisma = () => {
    const prisma = makePrisma();
    const table = prisma.userConversationCategory;
    const refuseId = (id: string) => {
      if (!/^[0-9a-f]{24}$/.test(id)) throw Object.assign(new Error('Malformed ObjectID'), { code: 'P2023' });
    };
    table.findFirst = jest.fn<any>().mockImplementation(async ({ where }: any) => { refuseId(where.id); return makeCategoryRow(); });
    table.updateMany = jest.fn<any>().mockImplementation(async ({ where }: any) => { refuseId(where.id); return { count: 1 }; });
    table.update = jest.fn<any>().mockImplementation(async ({ data }: any) => {
      if ([data.name, data.order, data.isExpanded].includes(null)) throw new Error('Argument must not be null');
      return makeCategoryRow(data);
    });
    return prisma;
  };
  const written = (prisma: ReturnType<typeof makePrisma>) => prisma.userConversationCategory.update.mock.calls.map(([args]: any[]) => args.data);

  it.each(['GET', 'PATCH', 'DELETE'] as const)('%s sur un identifiant qui n’en est pas un rend 400, sans toucher la base', async (method) => {
    const prisma = strictPrisma();
    const res = await send(prisma, method, '/abc', method === 'PATCH' ? { name: 'Travail' } : undefined);

    expect(res.statusCode).toBe(400);
    expect(prisma.userConversationCategory.findFirst).not.toHaveBeenCalled();
  });

  it('un identifiant invalide dans un nouvel ordre rend 400, et aucune position ne bouge', async () => {
    const prisma = strictPrisma();
    const res = await send(prisma, 'POST', '/reorder', { updates: [{ categoryId: CATEGORY_ID, order: 0 }, { categoryId: 'abc', order: 1 }] });

    expect(res.statusCode).toBe(400);
    expect(prisma.userConversationCategory.updateMany).not.toHaveBeenCalled();
  });

  it.each([{ name: null }, { order: null }, { isExpanded: null }])('%j ne change pas ce champ, et le reste s’écrit', async (field) => {
    const prisma = strictPrisma();
    const res = await send(prisma, 'PATCH', `/${CATEGORY_ID}`, { ...field, color: '#3B82F6' });

    expect(res.statusCode).toBe(200);
    expect(written(prisma)).toEqual([{ color: '#3B82F6' }]);
  });

  it('une couleur ou une icône à `null` s’efface', async () => {
    const prisma = strictPrisma();
    await send(prisma, 'PATCH', `/${CATEGORY_ID}`, { color: null, icon: null });

    expect(written(prisma)).toEqual([{ color: null, icon: null }]);
  });

  it('un nom vide rend 400, comme à la création', async () => {
    const prisma = strictPrisma();
    const res = await send(prisma, 'PATCH', `/${CATEGORY_ID}`, { name: '  ' });

    expect(res.statusCode).toBe(400);
    expect(written(prisma)).toEqual([]);
  });
});

// ─── Guard: missing prisma ────────────────────────────────────────────────────

describe('categoriesRoutes — missing prisma guard', () => {
  it('returns early without crashing when prisma is not decorated', async () => {
    const app = Fastify({ logger: false });
    await app.register(categoriesRoutes);
    await app.ready();
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});
