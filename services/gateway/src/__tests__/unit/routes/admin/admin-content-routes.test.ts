import Fastify, { FastifyInstance } from 'fastify';
import { describe, it, expect, beforeEach, afterAll, jest } from '@jest/globals';

// ---------------------------------------------------------------------------
// Module mocks — must precede all imports that reference these modules
// ---------------------------------------------------------------------------

jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: jest.fn(() => ({
    get: jest.fn<any>().mockResolvedValue(null),
    set: jest.fn<any>().mockResolvedValue(undefined),
    del: jest.fn<any>().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../../utils/logger', () => ({
  logError: jest.fn(),
  logInfo: jest.fn(),
}));

// ---------------------------------------------------------------------------
// Imports under test
// ---------------------------------------------------------------------------

import { registerContentRoutes } from '../../../../routes/admin/content';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const MOTIF = 'reason=signalement-4821';
const makeAuthContext = (role = 'ADMIN') => ({
  isAuthenticated: true,
  registeredUser: {
    id: '507f1f77bcf86cd799439011',
    role,
    username: 'admin',
  },
});

const VALID_MONGO_ID = '507f1f77bcf86cd799439012';

// ---------------------------------------------------------------------------
// Mock Prisma
// ---------------------------------------------------------------------------

const mockPrisma: any = {
  message: {
    findMany: jest.fn<any>(),
    count: jest.fn<any>(),
  },
  community: {
    findMany: jest.fn<any>(),
    count: jest.fn<any>(),
  },
  conversationShareLink: {
    findMany: jest.fn<any>(),
    count: jest.fn<any>(),
  },
  participant: {
    groupBy: jest.fn<any>(),
  },
};

function buildApp(role = 'ADMIN'): FastifyInstance {
  const app = Fastify({ logger: false });
  app.decorate('prisma', mockPrisma);
  app.decorate('authenticate', async (request: any) => {
    request.authContext = makeAuthContext(role);
  });
  app.register(registerContentRoutes);
  return app;
}

function buildNoAuthApp(): FastifyInstance {
  const app = Fastify({ logger: false });
  app.decorate('prisma', mockPrisma);
  app.decorate('authenticate', async () => undefined);
  app.register(registerContentRoutes);
  return app;
}

function buildPartialAuthApp(authContext: Record<string, any>): FastifyInstance {
  const app = Fastify({ logger: false });
  app.decorate('prisma', mockPrisma);
  app.decorate('authenticate', async (request: any) => {
    request.authContext = authContext;
  });
  app.register(registerContentRoutes);
  return app;
}

// ---------------------------------------------------------------------------
// GET /messages
// ---------------------------------------------------------------------------

describe('Admin content routes — GET /messages', () => {
  let app: FastifyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.message.findMany.mockResolvedValue([]);
    mockPrisma.message.count.mockResolvedValue(0);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('returns 401 when no authContext', async () => {
    const noAuthApp = buildNoAuthApp();
    await noAuthApp.ready();

    const response = await noAuthApp.inject({ method: 'GET', url: `/messages?${MOTIF}` });
    expect(response.statusCode).toBe(401);
    await noAuthApp.close();
  });

  it('returns 401 when authContext.isAuthenticated is false', async () => {
    const partialApp = buildPartialAuthApp({ isAuthenticated: false, registeredUser: null });
    await partialApp.ready();

    const response = await partialApp.inject({ method: 'GET', url: `/messages?${MOTIF}` });
    expect(response.statusCode).toBe(401);
    await partialApp.close();
  });

  it('returns 401 when authContext.registeredUser is null', async () => {
    const partialApp = buildPartialAuthApp({ isAuthenticated: true, registeredUser: null });
    await partialApp.ready();

    const response = await partialApp.inject({ method: 'GET', url: `/messages?${MOTIF}` });
    expect(response.statusCode).toBe(401);
    await partialApp.close();
  });

  it('returns 403 when role lacks canAccessAdmin (USER)', async () => {
    app = buildApp('USER');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: `/messages?${MOTIF}` });
    expect(response.statusCode).toBe(403);
  });

  it('returns 403 when role lacks canAccessAdmin (ANALYST)', async () => {
    const analystApp = buildApp('ANALYST');
    await analystApp.ready();

    const response = await analystApp.inject({ method: 'GET', url: `/messages?${MOTIF}` });
    expect(response.statusCode).toBe(403);
    await analystApp.close();
  });

  it('returns 403 when role has canAccessAdmin but lacks canModerateContent (AUDIT)', async () => {
    // AUDIT: canAccessAdmin=true, canModerateContent=false
    const auditApp = buildApp('AUDIT');
    await auditApp.ready();

    const response = await auditApp.inject({ method: 'GET', url: `/messages?${MOTIF}` });
    expect(response.statusCode).toBe(403);
    await auditApp.close();
  });

  it('returns 200 with empty list when no filters (ADMIN)', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: `/messages?${MOTIF}` });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.pagination).toBeDefined();
    expect(body.pagination.total).toBe(0);
  });

  it('returns 200 with messages list (MODERATOR)', async () => {
    const fakeMessage = {
      id: VALID_MONGO_ID,
      content: 'Hello',
      messageType: 'text',
      originalLanguage: 'en',
      isEdited: false,
      createdAt: new Date(),
      sender: { id: '1', userId: '1', displayName: 'Alice', avatar: null, type: 'user', language: 'en', user: null },
      conversation: { id: '2', identifier: 'conv-1', title: 'Test', type: 'direct' },
      attachments: [],
      _count: { replies: 0 },
    };
    mockPrisma.message.findMany.mockResolvedValue([fakeMessage]);
    mockPrisma.message.count.mockResolvedValue(1);

    const modApp = buildApp('MODERATOR');
    await modApp.ready();

    const response = await modApp.inject({ method: 'GET', url: `/messages?${MOTIF}` });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.pagination.total).toBe(1);
    await modApp.close();
  });

  it('returns 200 and passes search filter to prisma', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: `/messages?${MOTIF}&search=hello` });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.content).toBeDefined();
    expect(call.where.content.contains).toBe('hello');
  });

  /**
   * #4387 — le filtre `?search=` ne doit plus être un ORACLE sur le texte que
   * #4384 vient de masquer.
   *
   * Le témoin exerce l'oracle tel qu'un modérateur l'exploiterait : un message
   * à VUE UNIQUE dont le texte contient un terme rare, et la question « la
   * ligne remonte-t-elle ? ». Un témoin qui vérifierait seulement que
   * `content` sort à `null` passerait au vert sous l'ancienne implémentation —
   * elle masquait déjà le texte. Ce qui fuyait n'était pas la charge, c'était
   * l'APPARTENANCE de la ligne à la page.
   */
  describe('?search= n\'est plus un oracle sur le contenu masqué (#4387)', () => {
    const ID_PROTEGE = 'bbbbbbbbbbbbbbbbbbbbbbbb';
    const ID_ORDINAIRE = 'cccccccccccccccccccccccc';

    const ligne = (id: string, protection: Record<string, unknown> = {}) => ({
      id,
      content: 'le code du coffre est 4821',
      messageType: 'text',
      createdAt: new Date(),
      isEdited: false,
      isViewOnce: false,
      isBlurred: false,
      effectFlags: 0,
      expiresAt: null,
      deletedAt: null,
      isEncrypted: false,
      encryptionMode: null,
      sender: { id: 's', userId: 's', displayName: 'S', avatar: null, type: 'user', language: 'fr', user: null },
      conversation: { id: 'c', identifier: 'conv', title: 'T', type: 'direct' },
      attachments: [],
      _count: { replies: 0 },
      ...protection,
    });

    // `jest.clearAllMocks()` du `beforeEach` vide les APPELS, pas la file des
    // `mockResolvedValueOnce`. Sans ce `mockReset`, une file non consommée par
    // un témoin précédent (parce qu'il a fait un appel de moins) déborde sur le
    // suivant, qui échoue alors pour une raison qui n'est pas la sienne.
    beforeEach(() => {
      mockPrisma.message.findMany.mockReset();
      mockPrisma.message.count.mockReset();
      mockPrisma.message.findMany.mockResolvedValue([]);
      mockPrisma.message.count.mockResolvedValue(0);
    });

    it('un message à VUE UNIQUE ne remonte pas sur un terme de son texte masqué', async () => {
      // 1er findMany : la fenêtre de recherche. 2e : la page.
      mockPrisma.message.findMany
        .mockResolvedValueOnce([ligne(ID_PROTEGE, { isViewOnce: true })])
        .mockResolvedValueOnce([]);
      mockPrisma.message.count.mockResolvedValue(0);

      app = buildApp('ADMIN');
      await app.ready();
      const response = await app.inject({ method: 'GET', url: `/messages?${MOTIF}&search=4821` });
      expect(response.statusCode).toBe(200);

      // La page est restreinte aux ids SERVABLES — le protégé n'y est pas.
      const pageCall = mockPrisma.message.findMany.mock.calls[1][0];
      expect(pageCall.where.id).toEqual({ in: [] });
      // Et le `contains` a disparu : la pagination porte sur l'ensemble filtré,
      // sinon `total` recompterait ce que le filtre vient d'écarter.
      expect(pageCall.where.content).toBeUndefined();
      expect(JSON.parse(response.body).data).toEqual([]);
    });

    it('un message ORDINAIRE remonte toujours — la garde vise la protection, pas la recherche', async () => {
      mockPrisma.message.findMany
        .mockResolvedValueOnce([ligne(ID_ORDINAIRE)])
        .mockResolvedValueOnce([ligne(ID_ORDINAIRE)]);
      mockPrisma.message.count.mockResolvedValue(1);

      app = buildApp('ADMIN');
      await app.ready();
      const response = await app.inject({ method: 'GET', url: `/messages?${MOTIF}&search=4821` });

      const pageCall = mockPrisma.message.findMany.mock.calls[1][0];
      expect(pageCall.where.id).toEqual({ in: [ID_ORDINAIRE] });
      // Sans ce témoin, une garde qui écarterait TOUT passerait le précédent :
      // il n'exige qu'une absence.
      expect(JSON.parse(response.body).data).toHaveLength(1);
    });

    it('SANS `?search=`, la ligne protégée reste LISTÉE — le masquage sans effacement tient', async () => {
      mockPrisma.message.findMany.mockResolvedValue([ligne(ID_PROTEGE, { isViewOnce: true })]);
      mockPrisma.message.count.mockResolvedValue(1);

      app = buildApp('ADMIN');
      await app.ready();
      const response = await app.inject({ method: 'GET', url: `/messages?${MOTIF}` });

      const body = JSON.parse(response.body);
      // Une seule requête de page : le chemin sans recherche est inchangé.
      expect(mockPrisma.message.findMany.mock.calls[0][0].where.id).toBeUndefined();
      expect(body.data).toHaveLength(1);
      expect(body.data[0].isProtected).toBe(true);
      expect(body.data[0].content).toBeNull();
      // Le texte masqué ne sort par AUCUN champ de la ligne.
      expect(response.body).not.toContain('4821');
    });
  });

  it('returns 200 and applies period=today filter (createdAt gte)', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: `/messages?${MOTIF}&period=today` });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.createdAt).toBeDefined();
    expect(call.where.createdAt.gte).toBeInstanceOf(Date);
  });

  it('returns 200 and applies period=week filter', async () => {
    app = buildApp('BIGBOSS');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: `/messages?${MOTIF}&period=week` });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.createdAt).toBeDefined();
    expect(call.where.createdAt.gte).toBeInstanceOf(Date);
  });

  it('returns 200 and applies period=month filter', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: `/messages?${MOTIF}&period=month` });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.createdAt).toBeDefined();
    expect(call.where.createdAt.gte).toBeInstanceOf(Date);
  });

  it('returns 200 and applies type filter', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: `/messages?${MOTIF}&type=audio` });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.messageType).toBe('audio');
  });

  it('always filters deletedAt: null', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    await app.inject({ method: 'GET', url: `/messages?${MOTIF}` });

    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.deletedAt).toBeNull();
  });

  it('returns 500 when DB throws', async () => {
    mockPrisma.message.findMany.mockRejectedValue(new Error('DB error'));

    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: `/messages?${MOTIF}` });
    expect(response.statusCode).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// GET /communities
// ---------------------------------------------------------------------------

describe('Admin content routes — GET /communities', () => {
  let app: FastifyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.community.findMany.mockResolvedValue([]);
    mockPrisma.community.count.mockResolvedValue(0);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('returns 401 when no authContext', async () => {
    const noAuthApp = buildNoAuthApp();
    await noAuthApp.ready();

    const response = await noAuthApp.inject({ method: 'GET', url: '/communities' });
    expect(response.statusCode).toBe(401);
    await noAuthApp.close();
  });

  it('returns 403 when role lacks canAccessAdmin (USER)', async () => {
    app = buildApp('USER');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/communities' });
    expect(response.statusCode).toBe(403);
  });

  it('returns 403 when role has canAccessAdmin but lacks canManageCommunities (AUDIT)', async () => {
    // AUDIT: canAccessAdmin=true, canManageCommunities=false
    const auditApp = buildApp('AUDIT');
    await auditApp.ready();

    const response = await auditApp.inject({ method: 'GET', url: '/communities' });
    expect(response.statusCode).toBe(403);
    await auditApp.close();
  });

  it('returns 200 with empty list when no filters (ADMIN)', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/communities' });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.pagination.total).toBe(0);
  });

  it('returns 200 with communities list (BIGBOSS)', async () => {
    const fakeCommunity = {
      id: VALID_MONGO_ID,
      identifier: 'test-community',
      name: 'Test Community',
      description: 'A test community',
      avatar: null,
      isPrivate: false,
      createdAt: new Date(),
      creator: { id: '1', username: 'alice', displayName: 'Alice', avatar: null },
      _count: { members: 5, Conversation: 2 },
    };
    mockPrisma.community.findMany.mockResolvedValue([fakeCommunity]);
    mockPrisma.community.count.mockResolvedValue(1);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: '/communities' });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.pagination.total).toBe(1);
    await bigbossApp.close();
  });

  it('returns 200 and passes search filter to prisma (OR clause)', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/communities?search=test' });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.community.findMany.mock.calls[0][0];
    expect(call.where.OR).toBeDefined();
    expect(call.where.OR[0].name.contains).toBe('test');
    expect(call.where.OR[1].identifier.contains).toBe('test');
    expect(call.where.OR[2].description.contains).toBe('test');
  });

  it('returns 200 and applies isPrivate=true filter', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/communities?isPrivate=true' });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.community.findMany.mock.calls[0][0];
    expect(call.where.isPrivate).toBe(true);
  });

  it('returns 200 and applies isPrivate=false filter', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/communities?isPrivate=false' });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.community.findMany.mock.calls[0][0];
    expect(call.where.isPrivate).toBe(false);
  });

  it('returns 200 with MODERATOR role (has canManageCommunities)', async () => {
    // MODERATOR: canAccessAdmin=true, canManageCommunities=true
    const modApp = buildApp('MODERATOR');
    await modApp.ready();

    const response = await modApp.inject({ method: 'GET', url: '/communities' });
    expect(response.statusCode).toBe(200);
    await modApp.close();
  });

  it('returns 500 when DB throws', async () => {
    mockPrisma.community.findMany.mockRejectedValue(new Error('DB error'));

    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/communities' });
    expect(response.statusCode).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// GET /translations
// ---------------------------------------------------------------------------

describe('Admin content routes — GET /translations', () => {
  let app: FastifyInstance;

  const makeTranslationsField = () => ({
    fr: { text: 'Bonjour', translationModel: 'nllb', createdAt: new Date() },
    en: { text: 'Hello', translationModel: 'nllb', createdAt: new Date() },
  });

  const makeFakeMessageWithTranslations = (overrides: any = {}) => ({
    id: VALID_MONGO_ID,
    content: 'Hola',
    originalLanguage: 'es',
    translations: makeTranslationsField(),
    createdAt: new Date(),
    sender: { id: '1', userId: '1', displayName: 'Alice', user: { username: 'alice' } },
    conversation: { id: '2', identifier: 'conv-1', title: 'Test' },
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.message.findMany.mockResolvedValue([]);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('returns 401 when no authContext', async () => {
    const noAuthApp = buildNoAuthApp();
    await noAuthApp.ready();

    const response = await noAuthApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    expect(response.statusCode).toBe(401);
    await noAuthApp.close();
  });

  it('returns 403 when role lacks canAccessAdmin (USER)', async () => {
    app = buildApp('USER');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    expect(response.statusCode).toBe(403);
  });

  it('returns 403 when role has canAccessAdmin but lacks canManageTranslations (MODERATOR)', async () => {
    // MODERATOR: canAccessAdmin=true, canManageTranslations=false
    const modApp = buildApp('MODERATOR');
    await modApp.ready();

    const response = await modApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    expect(response.statusCode).toBe(403);
    await modApp.close();
  });

  it('laisse passer un ADMIN — la matrice UNIQUE lui accorde canManageTranslations', async () => {
    // Ce témoin exigeait un 403, et il ATTESTAIT une divergence : la matrice
    // locale de `routes/admin/services` posait
    // `ADMIN.canManageTranslations: false` quand la matrice CENTRALE — celle
    // qui fait autorité, et que les gardes de présence et de sanitisation
    // consultent — dit `true` depuis qu'ADMIN a reçu ce droit (#4152).
    //
    // Deux réponses à la même question, selon la route qui la posait. Le
    // témoin gelait la mauvaise ; il garde désormais la LOI.
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    expect(response.statusCode).not.toBe(403);
  });

  it('returns 200 with denormalized translations (BIGBOSS)', async () => {
    mockPrisma.message.findMany.mockResolvedValue([makeFakeMessageWithTranslations()]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.success).toBe(true);
    // One message with 2 language keys → 2 flat translation entries
    expect(body.data).toHaveLength(2);
    const langs = body.data.map((t: any) => t.targetLanguage).sort();
    expect(langs).toEqual(['en', 'fr']);
    expect(body.pagination.total).toBe(2);
    await bigbossApp.close();
  });

  it('returns 200 with empty list when no messages with translations (BIGBOSS)', async () => {
    mockPrisma.message.findMany.mockResolvedValue([]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.data).toHaveLength(0);
    expect(body.pagination.total).toBe(0);
    await bigbossApp.close();
  });

  it('returns 200 and passes sourceLanguage filter to prisma query', async () => {
    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}&sourceLanguage=es` });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.originalLanguage).toBe('es');
    await bigbossApp.close();
  });

  it('returns 200 and applies period=today filter to prisma query', async () => {
    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}&period=today` });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.createdAt).toBeDefined();
    expect(call.where.createdAt.gte).toBeInstanceOf(Date);
    await bigbossApp.close();
  });

  it('returns 200 and applies period=week filter to prisma query', async () => {
    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}&period=week` });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.createdAt).toBeDefined();
    expect(call.where.createdAt.gte).toBeInstanceOf(Date);
    await bigbossApp.close();
  });

  it('filters by targetLanguage in-memory after denormalization', async () => {
    mockPrisma.message.findMany.mockResolvedValue([makeFakeMessageWithTranslations()]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}&targetLanguage=fr` });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    // Only 'fr' entry survives the in-memory filter
    expect(body.data).toHaveLength(1);
    expect(body.data[0].targetLanguage).toBe('fr');
    expect(body.pagination.total).toBe(1);
    // targetLanguage must NOT reach the Prisma WHERE (it is not a Message field)
    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.targetLanguage).toBeUndefined();
    await bigbossApp.close();
  });

  /**
   * #4386 — la console de traduction ne sert plus le texte d'un message
   * SUPPRIMÉ ni d'un message PROTÉGÉ.
   *
   * Les témoins portent sur la VALEUR SERVIE, en traversant le sérialiseur
   * (`app.inject`), jamais sur le `select` ni sur le `where` : une garde
   * vérifiée sur la requête est vraie de la requête, pas de ce qui sort. Le
   * témoin du `where` juste au-dessus reste utile pour la RAISON du filtre —
   * il ne prouve rien sur la charge.
   */
  it('exclut du `where` les messages supprimés — `deletedAt: null`, comme la jumelle /messages', async () => {
    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    const args = (mockPrisma.message.findMany as any).mock.calls[0][0];
    expect(args.where.deletedAt).toBeNull();
    await bigbossApp.close();
  });

  it('charge les colonnes de protection — sans elles, la garde ne PEUT pas s\'appliquer', async () => {
    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    const args = (mockPrisma.message.findMany as any).mock.calls[0][0];
    // Un champ de protection présent au modèle et absent de la requête est un
    // piège armé : le prédicat répondrait « non protégé » sur TOUT message.
    for (const colonne of ['isViewOnce', 'isBlurred', 'effectFlags', 'expiresAt', 'isEncrypted', 'encryptionMode']) {
      expect(args.select[colonne]).toBe(true);
    }
    await bigbossApp.close();
  });

  it.each([
    ['vue unique', { isViewOnce: true }],
    ['flouté', { isBlurred: true }],
    ['éphémère expiré', { expiresAt: new Date(Date.now() - 60_000) }],
    ['chiffré', { isEncrypted: true }],
  ])('n\'expose NI le texte original NI la traduction d\'un message %s', async (_nom, protection) => {
    mockPrisma.message.findMany.mockResolvedValue([
      makeFakeMessageWithTranslations(protection as any),
    ]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    expect(response.statusCode).toBe(200);

    // La CHARGE ENTIÈRE est inspectée, pas seulement les deux champs qu'on
    // vise : le corps sert `content`, `originalContent` (le MÊME texte sous un
    // second nom) et `translatedContent`, et le schéma déclare les lignes en
    // `additionalProperties: true` — tout ce qui est chargé sort. Chercher
    // dans le texte brut est la seule lecture qui ne rate pas un troisième nom.
    expect(response.body).not.toContain('Hola');    // l'original
    expect(response.body).not.toContain('Bonjour'); // la traduction fr
    expect(response.body).not.toContain('Hello');   // la traduction en

    const body = JSON.parse(response.body);
    expect(body.data).toEqual([]);
    await bigbossApp.close();
  });

  it('sert normalement un message NON protégé — la garde vise la protection, pas la route', async () => {
    mockPrisma.message.findMany.mockResolvedValue([makeFakeMessageWithTranslations()]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    const body = JSON.parse(response.body);
    // Sans ce témoin, une garde qui exclut TOUT passerait les quatre ci-dessus.
    expect(body.data).toHaveLength(2);
    expect(response.body).toContain('Bonjour');
    await bigbossApp.close();
  });

  it('includes translations.not.null in prisma where clause', async () => {
    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });

    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.translations).toBeDefined();
    expect(call.where.translations.not).toBeNull();
    await bigbossApp.close();
  });

  it('denormalizes translation entries with correct shape', async () => {
    mockPrisma.message.findMany.mockResolvedValue([makeFakeMessageWithTranslations()]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    const body = JSON.parse(response.body);

    const entry = body.data.find((t: any) => t.targetLanguage === 'fr');
    expect(entry).toBeDefined();
    expect(entry.sourceLanguage).toBe('es');
    expect(entry.translatedContent).toBe('Bonjour');
    expect(entry.translationModel).toBe('nllb');
    expect(entry.message).toBeDefined();
    expect(entry.message.id).toBe(VALID_MONGO_ID);
    await bigbossApp.close();
  });

  it('returns 200 and applies period=month filter to prisma query', async () => {
    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}&period=month` });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.message.findMany.mock.calls[0][0];
    expect(call.where.createdAt).toBeDefined();
    expect(call.where.createdAt.gte).toBeInstanceOf(Date);
    await bigbossApp.close();
  });

  it('falls back to sourceLanguage=unknown when message has no originalLanguage', async () => {
    const msgNoLang = {
      id: VALID_MONGO_ID,
      content: 'Hello',
      originalLanguage: null,
      createdAt: new Date(),
      translations: {
        fr: { text: 'Bonjour', translationModel: 'nllb', createdAt: new Date() },
      },
      sender: { id: '1', userId: '1', displayName: 'Alice', user: { username: 'alice' } },
      conversation: { id: '2', identifier: 'conv-1', title: 'Test' },
    };
    mockPrisma.message.findMany.mockResolvedValue([msgNoLang]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}&targetLanguage=fr` });
    const body = JSON.parse(response.body);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].sourceLanguage).toBe('unknown');
    await bigbossApp.close();
  });

  it('preserves confidenceScore of 0 (numeric zero is a valid score)', async () => {
    const msgZeroScore = {
      ...makeFakeMessageWithTranslations(),
      translations: {
        fr: { text: 'Bonjour', translationModel: 'nllb', createdAt: new Date(), confidenceScore: 0 },
      },
    };
    mockPrisma.message.findMany.mockResolvedValue([msgZeroScore]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}&targetLanguage=fr` });
    const body = JSON.parse(response.body);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].confidenceScore).toBe(0);
    await bigbossApp.close();
  });

  it('returns null confidenceScore when translation entry lacks it', async () => {
    const msgNoScore = {
      ...makeFakeMessageWithTranslations(),
      translations: {
        fr: { text: 'Bonjour', translationModel: 'nllb', createdAt: new Date() }, // no confidenceScore
      },
    };
    mockPrisma.message.findMany.mockResolvedValue([msgNoScore]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}&targetLanguage=fr` });
    const body = JSON.parse(response.body);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].confidenceScore).toBeNull();
    await bigbossApp.close();
  });

  it('falls back to message createdAt when translation entry lacks createdAt', async () => {
    const msgDate = new Date('2026-01-15T10:00:00.000Z');
    const msgNoTransDate = {
      id: VALID_MONGO_ID,
      content: 'Hola',
      originalLanguage: 'es',
      createdAt: msgDate,
      translations: {
        fr: { text: 'Bonjour', translationModel: 'nllb' }, // no createdAt
      },
      sender: { id: '1', userId: '1', displayName: 'Alice', user: { username: 'alice' } },
      conversation: { id: '2', identifier: 'conv-1', title: 'Test' },
    };
    mockPrisma.message.findMany.mockResolvedValue([msgNoTransDate]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}&targetLanguage=fr` });
    const body = JSON.parse(response.body);
    expect(body.data).toHaveLength(1);
    expect(new Date(body.data[0].createdAt).getTime()).toBe(msgDate.getTime());
    await bigbossApp.close();
  });

  it('skips messages whose translations field is null (defensive branch)', async () => {
    const msgNullTrans = {
      id: VALID_MONGO_ID,
      content: 'Hello',
      originalLanguage: 'en',
      translations: null,
      createdAt: new Date(),
      sender: { id: '1', userId: '1', displayName: 'Alice', user: { username: 'alice' } },
      conversation: { id: '2', identifier: 'conv-1', title: 'Test' },
    };
    mockPrisma.message.findMany.mockResolvedValue([msgNullTrans]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    const body = JSON.parse(response.body);
    expect(body.data).toHaveLength(0);
    expect(body.pagination.total).toBe(0);
    await bigbossApp.close();
  });

  it('returns 500 when DB throws', async () => {
    mockPrisma.message.findMany.mockRejectedValue(new Error('DB error'));

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: `/translations?${MOTIF}` });
    expect(response.statusCode).toBe(500);
    await bigbossApp.close();
  });
});

// ---------------------------------------------------------------------------
// GET /share-links
// ---------------------------------------------------------------------------

describe('Admin content routes — GET /share-links', () => {
  let app: FastifyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.conversationShareLink.findMany.mockResolvedValue([]);
    mockPrisma.conversationShareLink.count.mockResolvedValue(0);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('returns 401 when no authContext', async () => {
    const noAuthApp = buildNoAuthApp();
    await noAuthApp.ready();

    const response = await noAuthApp.inject({ method: 'GET', url: '/share-links' });
    expect(response.statusCode).toBe(401);
    await noAuthApp.close();
  });

  it('returns 403 when role lacks canAccessAdmin (USER)', async () => {
    app = buildApp('USER');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/share-links' });
    expect(response.statusCode).toBe(403);
  });

  it('returns 403 when role has canAccessAdmin but lacks canManageConversations (AUDIT)', async () => {
    // AUDIT: canAccessAdmin=true, canManageConversations=false
    const auditApp = buildApp('AUDIT');
    await auditApp.ready();

    const response = await auditApp.inject({ method: 'GET', url: '/share-links' });
    expect(response.statusCode).toBe(403);
    await auditApp.close();
  });

  it('returns 200 with empty list when no filters (ADMIN)', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/share-links' });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.pagination.total).toBe(0);
  });

  it('returns 200 with share links list (BIGBOSS)', async () => {
    const fakeLink = {
      id: VALID_MONGO_ID,
      linkId: 'abc123',
      identifier: 'test-link',
      name: 'Test Link',
      description: null,
      maxUses: 100,
      currentUses: 5,
      maxConcurrentUsers: 10,
      currentConcurrentUsers: 2,
      expiresAt: null,
      isActive: true,
      allowAnonymousMessages: true,
      allowAnonymousFiles: false,
      allowAnonymousImages: false,
      createdAt: new Date(),
      creator: { id: '1', username: 'alice', displayName: 'Alice', avatar: null },
      conversation: { id: '2', identifier: 'conv-1', title: 'Test', type: 'group' },
    };
    mockPrisma.conversationShareLink.findMany.mockResolvedValue([fakeLink]);
    mockPrisma.conversationShareLink.count.mockResolvedValue(1);
    mockPrisma.participant.groupBy.mockResolvedValue([
      { shareLinkId: VALID_MONGO_ID, _count: { _all: 3 } },
    ]);

    const bigbossApp = buildApp('BIGBOSS');
    await bigbossApp.ready();

    const response = await bigbossApp.inject({ method: 'GET', url: '/share-links' });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].linkId).toBe('abc123');
    expect(body.data[0]._count).toEqual({ anonymousParticipants: 3 });
    expect(body.pagination.total).toBe(1);
    await bigbossApp.close();
  });

  it('returns 200 with MODERATOR role (has canManageConversations)', async () => {
    // MODERATOR: canAccessAdmin=true, canManageConversations=true
    const modApp = buildApp('MODERATOR');
    await modApp.ready();

    const response = await modApp.inject({ method: 'GET', url: '/share-links' });
    expect(response.statusCode).toBe(200);
    await modApp.close();
  });

  // #4693 — plus AUCUNE clé de jointure dans le `OR` : l'appartenance à la page était un oracle.
  it('returns 200 and passes search filter to prisma (name only)', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/share-links?search=mylink' });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.conversationShareLink.findMany.mock.calls[0][0];
    expect(call.where.OR).toBeDefined();
    expect(call.where.OR).toHaveLength(1);
    expect(call.where.OR[0].name.contains).toBe('mylink');
  });

  it('returns 200 and applies isActive=true filter', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/share-links?isActive=true' });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.conversationShareLink.findMany.mock.calls[0][0];
    expect(call.where.isActive).toBe(true);
  });

  it('returns 200 and applies isActive=false filter', async () => {
    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/share-links?isActive=false' });
    expect(response.statusCode).toBe(200);

    const call = mockPrisma.conversationShareLink.findMany.mock.calls[0][0];
    expect(call.where.isActive).toBe(false);
  });

  it('returns 500 when DB throws', async () => {
    mockPrisma.conversationShareLink.findMany.mockRejectedValue(new Error('DB error'));

    app = buildApp('ADMIN');
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/share-links' });
    expect(response.statusCode).toBe(500);
  });
});
