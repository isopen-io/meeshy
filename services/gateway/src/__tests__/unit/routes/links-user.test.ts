/**
 * Unit tests for links/user.ts routes.
 * Tests GET /links and GET /links/stats
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeAll, afterAll, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('../../../utils/logger', () => ({ logError: jest.fn() }));

const mockIsRegisteredUser = jest.fn<any>();

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => mockAuthMiddleware,
  UnifiedAuthRequest: {},
  isRegisteredUser: (...a: any[]) => mockIsRegisteredUser(...a),
}));

const mockAuthMiddleware = jest.fn<any>();

jest.mock('@meeshy/shared/types/api-schemas', () => ({
  errorResponseSchema: {
    type: 'object',
    properties: {
      success: { type: 'boolean' },
      error: { type: 'string' },
      message: { type: 'string' },
    },
  },
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { registerUserRoutes } from '../../../routes/links/user';
import { findFirstHonouringWhere } from '../../helpers/find-first-honouring-where';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = '507f1f77bcf86cd799439011';

const CONV_ID = '507f1f77bcf86cd799439088';
const OTHER_USER_ID = '507f1f77bcf86cd799439077';
// Un AUTRE membre, ACTIF dans la MÊME conversation — ni `USER_ID`. Placé en
// tête du double, il fait échouer tout `where` qui perdrait `userId` : la
// garde plate (#5191) le trouverait, jamais `null`.
const INTRUDER_USER_ID = '507f1f77bcf86cd799439066';
const BANNED_AT = new Date('2026-11-01T00:00:00Z');

const mockLink = {
  id: '507f1f77bcf86cd799439099',
  linkId: 'mshy_link_abc123',
  identifier: 'my-link',
  name: 'Test Link',
  isActive: true,
  currentUses: 5,
  maxUses: 100,
  expiresAt: null,
  createdAt: new Date('2025-01-01'),
  // La colonne `memberCount` : 0 pour toute conversation, personne ne l'écrit.
  conversation: { id: 'conv-1', title: 'Test Chat', type: 'group', description: 'Desc', memberCount: 0 },
  creator: { id: OTHER_USER_ID, username: 'creator1', firstName: 'C', lastName: 'R', displayName: null, avatar: null },
  description: 'Un lien de test',
  maxConcurrentUsers: 10,
  currentConcurrentUsers: 2,
  maxUniqueSessions: 50,
  currentUniqueSessions: 5,
  allowAnonymousMessages: true,
  allowAnonymousFiles: false,
  allowAnonymousImages: true,
  allowViewHistory: true,
  requireAccount: false,
  requireNickname: true,
  requireEmail: false,
  requireBirthday: false,
  allowedCountries: ['FR'],
  allowedLanguages: ['fr', 'en'],
  allowedIpRanges: [],
};

// ─── Prisma factory ───────────────────────────────────────────────────────────

function makePrisma(overrides: any = {}) {
  // `conversationShareLink`/`participant` sont extraits AVANT le spread final
  // — sans cela, `...rest` (l'ancien `...overrides` en queue) écraserait
  // ENTIÈREMENT le sous-objet fusionné dès qu'un appelant ne fournit qu'UNE
  // partie de ses méthodes (ex. `{count, aggregate}` sans `findMany`), perdant
  // silencieusement les défauts déjà posés (`findMany is not a function`,
  // seulement au premier appel — un piège classique de « le dernier spread
  // gagne » qu'aucun appelant du fichier d'origine n'avait révélé, tous
  // fournissant jusqu'ici les TROIS méthodes de `conversationShareLink` à
  // chaque override.
  const { conversationShareLink, participant, ...rest } = overrides;
  return {
    conversationShareLink: {
      findMany: jest.fn<any>().mockResolvedValue([mockLink]),
      // Le curseur (`?cursor=`) résout l'`id` du dernier élément de la page
      // précédente en une date de création — `null` par défaut (aucun test
      // qui n'active pas le curseur ne doit dépendre de ce mock).
      findFirst: jest.fn<any>().mockResolvedValue(null),
      count: jest.fn<any>().mockResolvedValue(1),
      aggregate: jest.fn<any>().mockResolvedValue({ _sum: { currentUses: 5 } }),
      ...conversationShareLink,
    },
    // Membership pour le scope `?conversationId=` — absent par défaut (les
    // témoins globaux, sans `conversationId`, ne l'appellent jamais).
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
      groupBy: jest.fn<any>().mockResolvedValue([{ conversationId: 'conv-1', _count: { _all: 8 } }]),
      ...participant,
    },
    user: { findUnique: jest.fn<any>().mockResolvedValue({ role: 'USER' }) },
    ...rest,
  };
}

/**
 * Le double d'appartenance pour `?conversationId=`, honorant son `where` — un
 * intrus actif dans la MÊME conversation, sous un AUTRE `userId`, fait
 * échouer tout `where` qui perdrait `userId` (#5191).
 */
function membershipParticipant(role: string) {
  return {
    findFirst: jest.fn<any>(
      findFirstHonouringWhere([
        { conversationId: CONV_ID, userId: INTRUDER_USER_ID, isActive: true, role: 'moderator' },
        { conversationId: CONV_ID, userId: USER_ID, isActive: true, role },
      ])
    ),
  };
}

// ─── App factory ──────────────────────────────────────────────────────────────

async function buildApp(authContext: any = { registeredUser: { id: USER_ID } }, prisma: unknown = makePrisma()): Promise<FastifyInstance> {
  mockAuthMiddleware.mockImplementation(async (req: any) => {
    (req as any).authContext = authContext;
  });
  mockIsRegisteredUser.mockImplementation((ctx: any) => ctx?.registeredUser !== undefined);

  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as any);
  await registerUserRoutes(app);
  await app.ready();
  return app;
}

// ─── GET /links ───────────────────────────────────────────────────────────────

describe('GET /links — not registered user', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp({ /* no registeredUser */ });
    mockIsRegisteredUser.mockReturnValue(false);
  });
  afterAll(async () => { await app.close(); });

  it('returns 403 when not a registered user', async () => {
    const res = await app.inject({ method: 'GET', url: '/links' });
    expect(res.statusCode).toBe(403);
  });
});

describe('GET /links — success with links', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp({ registeredUser: { id: USER_ID } });
    mockIsRegisteredUser.mockReturnValue(true);
  });
  afterAll(async () => { await app.close(); });

  it('returns 200 with links list', async () => {
    const res = await app.inject({ method: 'GET', url: '/links' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].linkId).toBe('mshy_link_abc123');
  });

  it('returns pagination metadata', async () => {
    const res = await app.inject({ method: 'GET', url: '/links?limit=10&offset=0' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.pagination).toBeDefined();
    expect(body.pagination.total).toBe(1);
  });
});

describe('GET /links — empty result', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID } };
    });

    const prismaWithEmpty = makePrisma({
      conversationShareLink: {
        findMany: jest.fn<any>().mockResolvedValue([]),
        count: jest.fn<any>().mockResolvedValue(0),
        aggregate: jest.fn<any>().mockResolvedValue({ _sum: { currentUses: null } }),
      },
    });

    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prismaWithEmpty as any);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('returns 200 with empty data array', async () => {
    const res = await app.inject({ method: 'GET', url: '/links' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data).toHaveLength(0);
    expect(body.pagination.total).toBe(0);
  });
});

describe('GET /links — DB error', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID } };
    });

    const prismaWithError = makePrisma({
      conversationShareLink: {
        findMany: jest.fn<any>().mockRejectedValue(new Error('DB failure')),
        count: jest.fn<any>().mockResolvedValue(0),
        aggregate: jest.fn<any>().mockResolvedValue({ _sum: { currentUses: null } }),
      },
    });

    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prismaWithError as any);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('returns 500 on DB error', async () => {
    const res = await app.inject({ method: 'GET', url: '/links' });
    expect(res.statusCode).toBe(500);
  });
});

describe('GET /links — link with null maxUses and expiresAt, no conversation title', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID } };
    });

    const linkWithNulls = {
      ...mockLink,
      name: null,
      maxUses: null,
      expiresAt: null,
      conversation: null,
    };

    const prisma = makePrisma({
      conversationShareLink: {
        findMany: jest.fn<any>().mockResolvedValue([linkWithNulls]),
        count: jest.fn<any>().mockResolvedValue(1),
        aggregate: jest.fn<any>().mockResolvedValue({ _sum: { currentUses: 5 } }),
      },
    });

    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as any);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('returns 200 with null fields properly mapped', async () => {
    const res = await app.inject({ method: 'GET', url: '/links' });
    expect(res.statusCode).toBe(200);
    const item = res.json().data[0];
    expect(item.name).toBeNull();
    expect(item.maxUses).toBeNull();
    expect(item.expiresAt).toBeNull();
    expect(item.conversationTitle).toBeNull();
  });
});

// ─── GET /links?conversationId= — #4170 crit. 1/2 : absorbe                ───
// ─── GET /conversations/:conversationId/links, corrige creatorId→createdBy ───

describe('GET /links?conversationId= — non-member', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID, role: 'USER' } };
    });
    // Un AUTRE membre existe, actif dans la MÊME conversation — jamais `USER_ID`.
    // Un `where` qui perdrait `userId` le trouverait et admettrait à tort.
    const prisma = makePrisma({
      participant: {
        findFirst: jest.fn<any>(
          findFirstHonouringWhere([
            { conversationId: CONV_ID, userId: INTRUDER_USER_ID, isActive: true, role: 'member' },
          ])
        ),
      },
    });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as any);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('returns the 404 of an unknown conversation — jamais un 500, jamais un 403 qui dirait qu\'elle existe (#8116)', async () => {
    const res = await app.inject({ method: 'GET', url: `/links?conversationId=${CONV_ID}` });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ success: false, error: 'Conversation not found' });
  });
});

/**
 * #20183 — la jumelle de #20135 côté LECTURE. Les liens d'une conversation sont
 * ses codes d'entrée VIVANTS : les servir à un membre exclu lui rend le passage
 * qu'on vient de lui retirer — et pour un modérateur banni, c'est la liste
 * ENTIÈRE, pas seulement la sienne.
 *
 * La ligne « active ET bannie » est un état que la base PORTE : bannir un
 * membre déjà inactif n'écrit que `bannedAt` (`conversationBanState`), et
 * `restore-for-me` rallumait `isActive` sans le lire (#10436, sans migration).
 */
describe('GET /links?conversationId= — membre actif-et-BANNI (#20183)', () => {
  let app: FastifyInstance;
  let prisma: any;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID, role: 'USER' } };
    });
    prisma = makePrisma({
      participant: {
        findFirst: jest.fn<any>(
          findFirstHonouringWhere([
            { conversationId: CONV_ID, userId: INTRUDER_USER_ID, isActive: true, role: 'moderator' },
            { conversationId: CONV_ID, userId: USER_ID, isActive: true, role: 'moderator', bannedAt: BANNED_AT },
          ])
        ),
      },
    });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as any);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('reçoit le 404 d\'une conversation inconnue, et aucun lien n\'est lu', async () => {
    const res = await app.inject({ method: 'GET', url: `/links?conversationId=${CONV_ID}` });
    expect(res.statusCode).toBe(404);
    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
  });
});

describe('GET /links?conversationId= — membre NON modérateur', () => {
  let app: FastifyInstance;
  let prisma: any;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID, role: 'USER' } };
    });
    prisma = makePrisma({
      participant: membershipParticipant('member'),
    });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  // Critère 7 de #4170 : le témoin interroge la RÉPONSE, pas seulement le
  // code — c'est exactement la classe de défaut que `creatorId` (colonne
  // inexistante sur ConversationShareLink) produisait ailleurs : un filtre
  // qui lève ne se voit qu'en LISANT ce qui revient.
  it('reçoit 200 et SES PROPRES liens (filtre createdBy, jamais creatorId)', async () => {
    const res = await app.inject({ method: 'GET', url: `/links?conversationId=${CONV_ID}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { conversationId: CONV_ID, createdBy: USER_ID } })
    );
    expect(prisma.conversationShareLink.count).toHaveBeenCalledWith(
      expect.objectContaining({ where: { conversationId: CONV_ID, createdBy: USER_ID } })
    );
  });

  it('meta.viewerIsModerator est `false`, présent dans le corps SÉRIALISÉ', async () => {
    const res = await app.inject({ method: 'GET', url: `/links?conversationId=${CONV_ID}` });
    // Après fast-json-stringify (res.json()), pas sur l'objet du handler —
    // c'est exactement le défaut que ce critère corrige (schéma sans
    // `properties` déclarées pour `meta`/`viewerIsModerator`).
    expect(res.json().meta.viewerIsModerator).toBe(false);
  });
});

describe('GET /links?conversationId= — modérateur de la conversation', () => {
  let app: FastifyInstance;
  let prisma: any;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID, role: 'USER' } };
    });
    prisma = makePrisma({
      participant: membershipParticipant('moderator'),
    });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('voit TOUS les liens de la conversation (aucun filtre createdBy)', async () => {
    const res = await app.inject({ method: 'GET', url: `/links?conversationId=${CONV_ID}` });
    expect(res.statusCode).toBe(200);
    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { conversationId: CONV_ID } })
    );
  });

  it('meta.viewerIsModerator est `true`, présent dans le corps sérialisé', async () => {
    const res = await app.inject({ method: 'GET', url: `/links?conversationId=${CONV_ID}` });
    expect(res.json().meta.viewerIsModerator).toBe(true);
  });

  it('?mine=true force la vue restreinte même pour un modérateur', async () => {
    await app.inject({ method: 'GET', url: `/links?conversationId=${CONV_ID}&mine=true` });
    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { conversationId: CONV_ID, createdBy: USER_ID } })
    );
  });
});

describe('GET /links — sans conversationId, meta est ABSENT (rien n\'a été calculé)', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp({ registeredUser: { id: USER_ID, role: 'USER' } });
    mockIsRegisteredUser.mockReturnValue(true);
  });
  afterAll(async () => { await app.close(); });

  it('ne porte aucune clé `meta` — un objet vide serait déjà une affirmation', async () => {
    const res = await app.inject({ method: 'GET', url: '/links' });
    expect(res.statusCode).toBe(200);
    expect(res.json().meta).toBeUndefined();
  });
});

describe('GET /links — expand=conversation,creator', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp({ registeredUser: { id: USER_ID, role: 'USER' } });
    mockIsRegisteredUser.mockReturnValue(true);
  });
  afterAll(async () => { await app.close(); });

  it('sans expand : conversation/creator ABSENTS (compat iOS/Android inchangée)', async () => {
    const res = await app.inject({ method: 'GET', url: '/links' });
    const item = res.json().data[0];
    expect(item.conversation).toBeUndefined();
    expect(item.creator).toBeUndefined();
    expect(item.conversationTitle).toBe('Test Chat');
  });

  it('avec expand=conversation,creator : les deux objets sont servis', async () => {
    const res = await app.inject({ method: 'GET', url: '/links?expand=conversation,creator' });
    const item = res.json().data[0];
    expect(item.conversation).toEqual({ id: 'conv-1', title: 'Test Chat', type: 'group', description: 'Desc', memberCount: 8 });
    expect(item.creator).toEqual(
      expect.objectContaining({ id: OTHER_USER_ID, username: 'creator1' })
    );
  });

  // #19283 — « Mène à Studio · 8 membres » : l'effectif part avec l'expansion, compté dans les membres présents.
  it("l'effectif servi est celui des membres présents, jamais la colonne que personne n'écrit", async () => {
    const prisma = makePrisma();
    const local = await buildApp({ registeredUser: { id: USER_ID, role: 'USER' } }, prisma);

    expect((await local.inject({ method: 'GET', url: '/links?expand=conversation' })).json().data[0].conversation.memberCount).toBe(8);
    expect(prisma.participant.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ isActive: true }) }));
    await local.close();
  });

  it("un simple membre lit « 199+ », un responsable l'effectif entier, comme dans la liste des conversations", async () => {
    const servedTo = async (role: string) => {
      const local = await buildApp({ registeredUser: { id: USER_ID, role: 'USER' } }, makePrisma({ participant: {
        groupBy: jest.fn<any>().mockResolvedValue([{ conversationId: 'conv-1', _count: { _all: 640 } }]),
        findMany: jest.fn<any>().mockResolvedValue([{ conversationId: 'conv-1', role }]),
      } }));
      const { conversation } = (await local.inject({ method: 'GET', url: '/links?expand=conversation' })).json().data[0];
      await local.close();
      return { memberCount: conversation.memberCount, memberCountCapped: conversation.memberCountCapped };
    };

    expect(await servedTo('member')).toEqual({ memberCount: 199, memberCountCapped: true });
    expect(await servedTo('admin')).toEqual({ memberCount: 640, memberCountCapped: undefined });
  });

  it('sans expand=conversation, aucun membre ne se compte', async () => {
    const prisma = makePrisma();
    const local = await buildApp({ registeredUser: { id: USER_ID, role: 'USER' } }, prisma);

    await local.inject({ method: 'GET', url: '/links' });

    expect(prisma.participant.groupBy).not.toHaveBeenCalled();
    await local.close();
  });

  // Troisième volet d'`expand`, au-delà des deux nommés au critère 1 :
  // `conversation-links-section.tsx` (web) affiche permissions et
  // restrictions dans sa popover de détails — des colonnes SCALAIRES du lien
  // lui-même, déjà chargées (aucun `select` ne les exclut de la requête).
  it('avec expand=policy : permissions et restrictions sont servies, absentes sinon', async () => {
    const withPolicy = await app.inject({ method: 'GET', url: '/links?expand=policy' });
    const item = withPolicy.json().data[0];
    expect(item.allowAnonymousMessages).toBe(true);
    expect(item.allowAnonymousFiles).toBe(false);
    expect(item.allowedLanguages).toEqual(['fr', 'en']);
    expect(item.description).toBe('Un lien de test');

    const withoutPolicy = await app.inject({ method: 'GET', url: '/links' });
    const bareItem = withoutPolicy.json().data[0];
    expect(bareItem.allowAnonymousMessages).toBeUndefined();
    expect(bareItem.allowedLanguages).toBeUndefined();
  });
});

describe('GET /links — include=summary', () => {
  let app: FastifyInstance;
  let prisma: any;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID, role: 'USER' } };
    });
    // `count` sert à la fois `total` (pagination) et les deux comptages de
    // `computeShareLinksSummary` (`totalLinks`/`activeLinks`) — une valeur
    // CONSTANTE, jamais `mockResolvedValueOnce` enchaîné : ce dernier
    // s'épuise après 3 appels et fausserait le test voisin de ce même bloc
    // (« sans include=summary »), qui rappelle `count` une 4e fois.
    prisma = makePrisma({
      conversationShareLink: {
        count: jest.fn<any>().mockResolvedValue(1),
        aggregate: jest.fn<any>().mockResolvedValue({ _sum: { currentUses: 5 } }),
      },
    });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('meta.summary porte des mesures RÉELLES — aucun champ fabriqué (crit. 3)', async () => {
    const res = await app.inject({ method: 'GET', url: '/links?include=summary' });
    expect(res.statusCode).toBe(200);
    const summary = res.json().meta.summary;
    expect(summary).toEqual({ totalLinks: 1, activeLinks: 1, totalUses: 5 });
    // Aucun `memberCount`/`anonymousCount`/`spokenLanguages` — le défaut
    // fabriqué de `GET /links/my-links` (admin.ts) ne se propage pas ici.
    expect(summary.memberCount).toBeUndefined();
    expect(summary.spokenLanguages).toBeUndefined();
  });

  it('sans include=summary, meta.summary est absent', async () => {
    const res = await app.inject({ method: 'GET', url: '/links' });
    expect(res.statusCode).toBe(200);
    expect(res.json().meta).toBeUndefined();
  });
});

describe('GET /links — pagination', () => {
  let app: FastifyInstance;
  let prisma: any;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID, role: 'USER' } };
    });
    prisma = makePrisma();
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('?offset= reste accepté (compat iOS `listMyLinks`/Android `listMyLinks` — hors territoire de ce lot)', async () => {
    await app.inject({ method: 'GET', url: '/links?offset=10&limit=5' });
    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 10, take: 5 })
    );
  });

  // #4351 critère 3 — remplace « la réponse porte les DEUX formes, jamais une
  // seule », qui gardait exactement ce que l'issue appelle le défaut : deux
  // objets de pagination côte à côte dans un même corps, sans que l'appelant
  // puisse savoir lequel fait foi. Ce n'est pas le SUPPORT de l'offset qui
  // devait disparaître — `?offset=` reste accepté, le témoin ci-dessus le
  // garde — c'est leur COHABITATION.
  it('sans curseur : `pagination` SEUL — `cursorPagination` est absent du corps', async () => {
    const res = await app.inject({ method: 'GET', url: '/links' });
    const body = res.json();
    expect(body.pagination).toEqual(expect.objectContaining({ total: 1, offset: 0, limit: 50 }));
    expect(body.cursorPagination).toBeUndefined();
  });

  it('avec `?cursor=` : `cursorPagination` SEUL — `pagination` est absent du corps', async () => {
    prisma.conversationShareLink.findFirst.mockResolvedValueOnce({ createdAt: new Date('2025-06-01') });
    const res = await app.inject({ method: 'GET', url: `/links?cursor=${mockLink.id}` });
    const body = res.json();
    // Ce témoin garde la SÉLECTION DE FORME (`cursorPagination` seul, `pagination`
    // absent). Le mock ne rend qu'UN lien (< limit) : c'est une page finale, donc
    // `hasMore` est faux et `nextCursor` est `null` — un curseur rendu sur une
    // dernière page forcerait un aller-retour vide (cf. `buildCursorPaginationMeta`,
    // aligné sur `sliceByIdCursor` et le `cursorPage` canonique).
    expect(body.cursorPagination).toEqual(
      expect.objectContaining({ limit: 50, hasMore: false, nextCursor: null })
    );
    expect(body.pagination).toBeUndefined();
  });

  it('et un curseur ne paie AUCUN comptage de toute la collection', async () => {
    // Le `count()` partait sur chaque appel, curseur compris, pour alimenter
    // un `total` que la pagination par curseur ne porte pas. Ce témoin
    // n'assertit pas la RÉPONSE — elle serait identique dans les deux cas —
    // mais le travail SERVEUR, seul endroit où la dépense se voit.
    prisma.conversationShareLink.count.mockClear();
    prisma.conversationShareLink.findFirst.mockResolvedValueOnce({ createdAt: new Date('2025-06-01') });

    await app.inject({ method: 'GET', url: `/links?cursor=${mockLink.id}` });

    expect(prisma.conversationShareLink.count).not.toHaveBeenCalled();
  });

  it('alors que sans curseur, il le paie — sinon `total` serait fabriqué', async () => {
    prisma.conversationShareLink.count.mockClear();

    await app.inject({ method: 'GET', url: '/links' });

    expect(prisma.conversationShareLink.count).toHaveBeenCalled();
  });

  it('?cursor=<id> résout la date de création du curseur et filtre createdAt < elle, sans `skip`', async () => {
    prisma.conversationShareLink.findFirst.mockResolvedValueOnce({ createdAt: new Date('2025-06-01') });
    await app.inject({ method: 'GET', url: `/links?cursor=${mockLink.id}` });
    const call = prisma.conversationShareLink.findMany.mock.calls.at(-1)[0];
    expect(call.where.createdAt).toEqual({ lt: new Date('2025-06-01') });
    expect(call.skip).toBeUndefined();
  });
});

// ─── GET /links?q= — #4962 : filtre name/identifier, compose avec le scope ──

describe('GET /links?q= — filtre name/identifier', () => {
  let app: FastifyInstance;
  let prisma: any;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID, role: 'USER' } };
    });
    prisma = makePrisma();
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('sans conversationId : `q` compose avec le scope `createdBy` (jamais un contournement)', async () => {
    const res = await app.inject({ method: 'GET', url: '/links?q=test' });
    expect(res.statusCode).toBe(200);
    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          createdBy: USER_ID,
          OR: [
            { name: { contains: 'test', mode: 'insensitive' } },
            { identifier: { contains: 'test', mode: 'insensitive' } },
          ],
        },
      })
    );
  });

  it('filtre aussi le comptage de pagination (`total` reflète le `q`, jamais toute la collection)', async () => {
    await app.inject({ method: 'GET', url: '/links?q=test' });
    expect(prisma.conversationShareLink.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { name: { contains: 'test', mode: 'insensitive' } },
            { identifier: { contains: 'test', mode: 'insensitive' } },
          ],
        }),
      })
    );
  });

  it('un `q` vide ou fait de blancs n\'ajoute aucun filtre (traité comme absent)', async () => {
    await app.inject({ method: 'GET', url: '/links?q=%20%20' });
    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { createdBy: USER_ID } })
    );
  });

  it('sans `q`, aucune clause `OR` — non-régression du chemin nominal', async () => {
    await app.inject({ method: 'GET', url: '/links' });
    const call = prisma.conversationShareLink.findMany.mock.calls.at(-1)[0];
    expect(call.where.OR).toBeUndefined();
  });
});

describe('GET /links?q=&conversationId= — compose avec le scope conversation', () => {
  let app: FastifyInstance;
  let prisma: any;

  it('membre non-modérateur : `q` s\'ajoute à `{conversationId, createdBy}`, ne l\'élargit jamais', async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID, role: 'USER' } };
    });
    prisma = makePrisma({
      participant: membershipParticipant('member'),
    });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma);
    await registerUserRoutes(app);
    await app.ready();

    const res = await app.inject({ method: 'GET', url: `/links?conversationId=${CONV_ID}&q=abc` });
    expect(res.statusCode).toBe(200);
    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          conversationId: CONV_ID,
          createdBy: USER_ID,
          OR: [
            { name: { contains: 'abc', mode: 'insensitive' } },
            { identifier: { contains: 'abc', mode: 'insensitive' } },
          ],
        },
      })
    );
    await app.close();
  });

  it('modérateur : `q` s\'ajoute à `{conversationId}` seul (portée déjà élargie par le rôle, pas par `q`)', async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID, role: 'USER' } };
    });
    prisma = makePrisma({
      participant: membershipParticipant('moderator'),
    });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma);
    await registerUserRoutes(app);
    await app.ready();

    await app.inject({ method: 'GET', url: `/links?conversationId=${CONV_ID}&q=abc` });
    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          conversationId: CONV_ID,
          OR: [
            { name: { contains: 'abc', mode: 'insensitive' } },
            { identifier: { contains: 'abc', mode: 'insensitive' } },
          ],
        },
      })
    );
    await app.close();
  });
});

describe('GET /links — fields= (sparse fieldset)', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp({ registeredUser: { id: USER_ID, role: 'USER' } });
    mockIsRegisteredUser.mockReturnValue(true);
  });
  afterAll(async () => { await app.close(); });

  it('ne rend que les champs demandés', async () => {
    const res = await app.inject({ method: 'GET', url: '/links?fields=id,linkId,isActive' });
    const item = res.json().data[0];
    expect(Object.keys(item).sort()).toEqual(['id', 'isActive', 'linkId']);
  });
});

// ─── GET /links/stats ─────────────────────────────────────────────────────────

describe('GET /links/stats — not registered', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(false);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = {};
    });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', makePrisma() as any);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('returns 403 when not a registered user', async () => {
    const res = await app.inject({ method: 'GET', url: '/links/stats' });
    expect(res.statusCode).toBe(403);
  });
});

describe('GET /links/stats — success', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID } };
    });

    const prisma = makePrisma({
      conversationShareLink: {
        findMany: jest.fn<any>().mockResolvedValue([]),
        count: jest.fn<any>().mockResolvedValue(3),
        aggregate: jest.fn<any>().mockResolvedValue({ _sum: { currentUses: 42 } }),
      },
    });

    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as any);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('returns 200 with stats', async () => {
    const res = await app.inject({ method: 'GET', url: '/links/stats' });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.totalLinks).toBe(3);
    expect(data.totalUses).toBe(42);
  });

  // #4170 — alias déprécié : la porte annonce sa succession (RFC 9745 +
  // RFC 8288 `successor-version`) plutôt que de se taire, comme l'exige
  // `utils/deprecation.ts`. iOS ET Android l'appellent encore (mesuré par
  // grep, hors territoire de ce lot) : la porte reste VIVANTE.
  it('annonce sa dépréciation (Deprecation + Link successor-version) — iOS/Android l\'appellent encore', async () => {
    const res = await app.inject({ method: 'GET', url: '/links/stats' });
    expect(res.headers['deprecation']).toBe('@1787961600');
    expect(res.headers['link']).toContain('</api/v1/links?include=summary>; rel="successor-version"');
  });
});

describe('GET /links/stats — null currentUses sum', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID } };
    });

    const prisma = makePrisma({
      conversationShareLink: {
        findMany: jest.fn<any>().mockResolvedValue([]),
        count: jest.fn<any>().mockResolvedValue(0),
        aggregate: jest.fn<any>().mockResolvedValue({ _sum: { currentUses: null } }),
      },
    });

    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as any);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('returns totalUses as 0 when aggregate sum is null', async () => {
    const res = await app.inject({ method: 'GET', url: '/links/stats' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.totalUses).toBe(0);
  });
});

describe('GET /links/stats — DB error', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    mockIsRegisteredUser.mockReturnValue(true);
    mockAuthMiddleware.mockImplementation(async (req: any) => {
      (req as any).authContext = { registeredUser: { id: USER_ID } };
    });

    const prisma = makePrisma({
      conversationShareLink: {
        findMany: jest.fn<any>().mockResolvedValue([]),
        count: jest.fn<any>().mockRejectedValue(new Error('DB error')),
        aggregate: jest.fn<any>().mockResolvedValue({ _sum: { currentUses: null } }),
      },
    });

    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as any);
    await registerUserRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it('returns 500 on DB error', async () => {
    const res = await app.inject({ method: 'GET', url: '/links/stats' });
    expect(res.statusCode).toBe(500);
  });
});
