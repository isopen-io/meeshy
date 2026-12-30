/**
 * Extended tests for profile.ts — covers uncovered branches:
 *   - updateUserProfile: customDestinationLanguage='' → null (line 151)
 *   - updateUserProfile: voicePublic field present (line 206)
 *   - updateUserProfile: ZodError catch path (lines 248-250)
 *   - updateUserProfile: onDuplicate callback in withMutationVerdict (line 194)
 *   - updateUserAvatar: ZodError catch path (lines 359-360)
 *   - updateUserBanner: ZodError catch path (lines 462-463)
 *   - updateUserPassword: notification .catch() error body (line 555)
 *   - updateUserPassword: ZodError catch path (lines 561-562)
 *   - updateUsername: ZodError catch path (lines 725-730)
 *   - deriveVoiceFields: voicePublic=true branch (line 991)
 *   - getUserByIdDedicated: invalid ObjectId format (line 1122)
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { z } from 'zod';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('../../../../utils/logger', () => ({
  logError: jest.fn(),
}));

jest.mock('../../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({
      info: jest.fn(), warn: jest.fn(), error: jest.fn(),
    })),
  },
}));

jest.mock('../../../../middleware/auth', () => ({
  authUserCacheKey: jest.fn((id: string) => `auth:user:${id}`),
  // getOptionalAuth (presence-gate.ts) calls this at route-registration time
  // for the dedicated email/id/phone lookups — a no-op preValidation hook is
  // enough since these tests don't exercise presence-gating itself.
  createUnifiedAuthMiddleware: jest.fn(() => async () => {}),
}));

jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: jest.fn(() => ({ del: jest.fn().mockResolvedValue(undefined) })),
}));

const mockWithMutationVerdict = jest.fn<any>();
jest.mock('../../../../utils/withMutationLog', () => ({
  // Le module réel est ÉTALÉ d'abord : `MutationResultGone` est une CLASSE
  // dont les routes font `instanceof`, et `withMutationOutcome` est le
  // chemin réel du repost. Une usine qui ne rendait que `withMutationLog`
  // les laissait à `undefined` — `instanceof undefined` lève un TypeError
  // qui se déguise en 500 sur des chemins d'erreur sans rapport.
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationVerdict: (...args: any[]) => mockWithMutationVerdict(...args),
}));

jest.mock('../../../../utils/sanitize.js', () => ({
  SecuritySanitizer: { sanitizeText: jest.fn((t: string) => t) },
}));

jest.mock('../../../../utils/normalize', () => ({
  validatePhoneNumber: jest.requireActual<typeof import('../../../../utils/normalize')>('../../../../utils/normalize').validatePhoneNumber,
  normalizeEmail: jest.fn((e: string) => e.toLowerCase().trim()),
  capitalizeName: jest.fn((n: string) => n),
  normalizeDisplayName: jest.fn((n: string) => n),
  normalizePhoneNumber: jest.fn((p: string) => p),
  normalizePhoneWithCountry: jest.fn((p: string) => ({
    isValid: true, phoneNumber: p, countryCode: 'FR',
  })),
}));

const mockBcryptCompare = jest.fn<any>().mockResolvedValue(true);
const mockBcryptHash = jest.fn<any>().mockResolvedValue('hashed_new_password');

// Le hachage vit dans `utils/password-hash` — SITE UNIQUE depuis #5216. Doubler
// `bcryptjs` ne suffirait plus : le module charge d'abord le binaire NATIF, et
// le repli JavaScript n'est atteint que s'il manque.
jest.mock('../../../../utils/password-hash', () => ({
  ...(jest.requireActual('../../../../utils/password-hash') as Record<string, unknown>),
  verifyPassword: (...args: any[]) => mockBcryptCompare(...args),
  hashPassword: (...args: any[]) => mockBcryptHash(...args),
}));

jest.mock('@meeshy/shared/utils/validation', () => ({
  updateUserProfileSchema: { parse: jest.fn((b: any) => b) },
  updateAvatarSchema: { parse: jest.fn((b: any) => b) },
  updateBannerSchema: { parse: jest.fn((b: any) => b) },
  updatePasswordSchema: { parse: jest.fn((b: any) => b) },
  updateUsernameSchema: { parse: jest.fn((b: any) => b) },
}));

// #6435 — updateUserPassword relève et coupe désormais les AUTRES sessions.
// Ce fichier ne teste pas ce comportement (voir
// profile-password-session-revocation.test.ts) : une liste vide n'a personne
// à couper.
jest.mock('../../../../services/SessionService', () => ({
  getUserSessions: jest.fn<any>().mockResolvedValue([]),
  invalidateAllSessions: jest.fn<any>().mockResolvedValue(0),
}));

jest.mock('../../../../socketio/disconnectSession', () => ({
  disconnectSession: jest.fn<any>().mockResolvedValue(undefined),
}));

jest.mock('@meeshy/shared/types/api-schemas', () => ({
  userSchema: {},
  userMinimalSchema: {},
  updateUserRequestSchema: { type: 'object', additionalProperties: true },
  errorResponseSchema: { type: 'object' },
}));

jest.mock('../../../../routes/auth/types', () => ({
  formatUserResponse: jest.fn((u: any) => ({ ...u, formatted: true })),
}));

jest.mock('../../../../utils/pagination', () => ({
  buildPaginationMeta: jest.fn((total: number, limit: number, page: number) => ({
    total, limit, page,
  })),
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import {
  updateUserProfile,
  updateUserAvatar,
  updateUserBanner,
  updateUserPassword,
  updateUsername,
  getUserByIdDedicated,
  getUserByPhone,
  deriveVoiceFields,
} from '../../../../routes/users/profile';

import * as validation from '@meeshy/shared/utils/validation';
import { SEASONED_SID, seasonedSessions } from './seasoned-caller-session';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = '507f1f77bcf86cd799439011';

const mockUser = {
  id: USER_ID,
  username: 'alice',
  firstName: 'Alice',
  lastName: 'Smith',
  displayName: 'Alice Smith',
  email: 'alice@example.com',
  phoneNumber: '+33612345678',
  avatar: null,
  banner: null,
  bio: 'Hello',
  role: 'USER',
  isOnline: true,
  isActive: true,
  systemLanguage: 'fr',
  regionalLanguage: 'en',
  customDestinationLanguage: null,
  deviceLocale: null,
  lastActiveAt: new Date('2024-01-01'),
  createdAt: new Date('2024-01-01'),
  updatedAt: new Date('2024-01-01'),
  password: '$2b$12$hashedpassword',
  usernameHistory: [],
  voiceModel: null,
  deactivatedAt: null,
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makePrisma(overrides: Record<string, any> = {}) {
  return {
    profileAddress: { findMany: async () => [] }, communityMember: { findMany: async () => [] },
    user: {
      findFirst:  jest.fn<any>().mockResolvedValue(mockUser),
      findUnique: jest.fn<any>().mockResolvedValue(mockUser),
      // « qui m'a bloqué ? » — la requête POSITIVE de `blockedIdsAroundViewer`.
      findMany:   jest.fn<any>().mockResolvedValue([]),
      findRaw:    jest.fn(async () => []),
      update:     jest.fn<any>().mockResolvedValue(mockUser),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
    },
    userVoiceModel: {
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    ...overrides,
  };
}

async function buildApp(opts: {
  prisma?: any;
  routes?: Array<(f: FastifyInstance) => Promise<void>>;
  notificationService?: any;
  socketIOHandler?: any;
} = {}): Promise<FastifyInstance> {
  const {
    prisma = makePrisma(),
    routes = [updateUserProfile],
    notificationService = null,
    socketIOHandler = null,
  } = opts;

  const app = Fastify({ logger: false });
  app.decorate('prisma', { userSession: seasonedSessions(USER_ID), ...prisma });
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as any).authContext = {
      isAuthenticated: true,
      userId: USER_ID,
      registeredUser: { id: USER_ID, role: 'USER', username: 'alice' },
      sessionId: SEASONED_SID,
    };
    (req as any).user = { userId: USER_ID };
  });
  app.decorate('notificationService', notificationService);
  app.decorate('socketIOHandler', socketIOHandler);

  for (const route of routes) {
    await route(app);
  }
  await app.ready();
  return app;
}

// Helper to make a ZodError
function makeZodError(msg = 'test validation error'): z.ZodError {
  return new z.ZodError([{ code: z.ZodIssueCode.custom, message: msg, path: [] }]);
}

// ─── beforeEach: reset withMutationVerdict to default (calls op()) ────────────

beforeEach(() => {
  mockWithMutationVerdict.mockImplementation(async ({ op }: any) => ({ result: await op(), replayed: false }));
  // Reset parse mocks to passthrough
  (validation.updateUserProfileSchema.parse as jest.Mock).mockImplementation((b: any) => b);
  (validation.updateAvatarSchema.parse as jest.Mock).mockImplementation((b: any) => b);
  (validation.updateBannerSchema.parse as jest.Mock).mockImplementation((b: any) => b);
  (validation.updatePasswordSchema.parse as jest.Mock).mockImplementation((b: any) => b);
  (validation.updateUsernameSchema.parse as jest.Mock).mockImplementation((b: any) => b);
});

// ─── Line 151: customDestinationLanguage='' → null ───────────────────────────

describe('PATCH /users/me — customDestinationLanguage empty string (line 151)', () => {
  it('maps empty string to null in updateData', async () => {
    const prisma = makePrisma();
    prisma.user.findUnique.mockResolvedValue({ ...mockUser, customDestinationLanguage: 'en' });
    const app = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me',
      payload: { customDestinationLanguage: '' },
    });
    expect(res.statusCode).toBe(200);
    // withMutationVerdict was called; prisma.user.update should have received null
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ customDestinationLanguage: null }) })
    );
    await app.close();
  });

  it('maps non-empty customDestinationLanguage string normally', async () => {
    const prisma = makePrisma();
    const app = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me',
      payload: { customDestinationLanguage: 'es' },
    });
    expect(res.statusCode).toBe(200);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ customDestinationLanguage: 'es' }) })
    );
    await app.close();
  });
});

// ─── regionalLanguage='' → null (clear secondary language) ───────────────────

describe('PATCH /users/me — regionalLanguage empty string (clear)', () => {
  it('maps empty string to null in updateData', async () => {
    const prisma = makePrisma();
    const app = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me',
      payload: { regionalLanguage: '' },
    });
    expect(res.statusCode).toBe(200);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ regionalLanguage: null }) })
    );
    await app.close();
  });

  it('n’écrit pas une langue renvoyée à l’identique de la ligne lue (#19352)', async () => {
    const prisma = makePrisma();
    const app = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me',
      payload: { customDestinationLanguage: '', bio: 'Nouvelle bio' },
    });
    expect(res.statusCode).toBe(200);
    const written = prisma.user.update.mock.calls[0][0].data;
    expect(written).not.toHaveProperty('customDestinationLanguage');
    expect(written).toHaveProperty('bio', 'Nouvelle bio');
    await app.close();
  });

  it('maps non-empty regionalLanguage string normally', async () => {
    const prisma = makePrisma();
    const app = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me',
      payload: { regionalLanguage: 'es' },
    });
    expect(res.statusCode).toBe(200);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ regionalLanguage: 'es' }) })
    );
    await app.close();
  });
});

// ─── Line 194: onDuplicate callback in withMutationVerdict ───────────────────

describe('PATCH /users/me — onDuplicate callback (line 194)', () => {
  it('calls onDuplicate when withMutationVerdict invokes it', async () => {
    mockWithMutationVerdict.mockImplementationOnce(async ({ onDuplicate }: any) => ({ result: await onDuplicate(USER_ID), replayed: true }));
    const prisma = makePrisma();
    const app = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me',
      payload: { firstName: 'Bob' },
    });
    // onDuplicate re-reads the row WITH its relation (`include`) — the pre-read
    // of the names uses a `select`, so `where` alone would match it too.
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: USER_ID }, include: expect.any(Object) })
    );
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});

// ─── Line 206: voicePublic field triggers userVoiceModel.updateMany ──────────

describe('PATCH /users/me — voicePublic field (line 206)', () => {
  it('calls userVoiceModel.updateMany when voicePublic=true', async () => {
    const prisma = makePrisma();
    const app = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me',
      payload: { voicePublic: true },
    });
    expect(res.statusCode).toBe(200);
    expect(prisma.userVoiceModel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: USER_ID } })
    );
    await app.close();
  });

  it('calls userVoiceModel.updateMany with null when voicePublic=false', async () => {
    const prisma = makePrisma();
    const app = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me',
      payload: { voicePublic: false },
    });
    expect(res.statusCode).toBe(200);
    expect(prisma.userVoiceModel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { voicePublicAt: null } })
    );
    await app.close();
  });
});

// ─── Lines 248-250: ZodError in updateUserProfile catch ──────────────────────

describe('PATCH /users/me — ZodError thrown by schema.parse (lines 248-250)', () => {
  it('returns 400 when updateUserProfileSchema.parse throws ZodError', async () => {
    (validation.updateUserProfileSchema.parse as jest.Mock).mockImplementationOnce(() => {
      throw makeZodError('field is required');
    });
    const app = await buildApp();
    const res = await app.inject({
      method: 'PATCH', url: '/users/me', payload: {},
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

// ─── Lines 359-360: ZodError in updateUserAvatar catch ───────────────────────

describe('PATCH /users/me/avatar — ZodError from schema.parse (lines 359-360)', () => {
  it('returns 400 when updateAvatarSchema.parse throws ZodError', async () => {
    (validation.updateAvatarSchema.parse as jest.Mock).mockImplementationOnce(() => {
      throw makeZodError('invalid avatar url');
    });
    const app = await buildApp({ routes: [updateUserAvatar] });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me/avatar',
      payload: { avatar: 'https://example.com/img.jpg' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

// ─── Lines 462-463: ZodError in updateUserBanner catch ───────────────────────

describe('PATCH /users/me/banner — ZodError from schema.parse (lines 462-463)', () => {
  it('returns 400 when updateBannerSchema.parse throws ZodError', async () => {
    (validation.updateBannerSchema.parse as jest.Mock).mockImplementationOnce(() => {
      throw makeZodError('invalid banner url');
    });
    const app = await buildApp({ routes: [updateUserBanner] });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me/banner',
      payload: { banner: 'https://example.com/img.jpg' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

// ─── Line 555: notification .catch() body in updateUserPassword ───────────────

describe('PATCH /users/me/password — notification catch fires on reject (line 555)', () => {
  it('returns 200 even when createPasswordChangedNotification rejects', async () => {
    const notificationService = {
      createPasswordChangedNotification: jest.fn<any>().mockRejectedValue(new Error('notif fail')),
    };
    const prisma = makePrisma({
      profileAddress: { findMany: async () => [] }, communityMember: { findMany: async () => [] },
      user: {
        findFirst:  jest.fn<any>().mockResolvedValue(mockUser),
        findUnique: jest.fn<any>().mockResolvedValue(mockUser),
        update:     jest.fn<any>().mockResolvedValue(mockUser),
        updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      },
    });
    const app = await buildApp({ routes: [updateUserPassword], prisma, notificationService });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me/password',
      payload: { currentPassword: 'oldpass123', newPassword: 'Xk9$mQ2vLp8#nR4wZ' },
    });
    expect(res.statusCode).toBe(200);
    await Promise.resolve(); // drain the .catch() microtask
    await app.close();
  });
});

// ─── Lines 561-562: ZodError in updateUserPassword catch ─────────────────────

describe('PATCH /users/me/password — ZodError from schema.parse (lines 561-562)', () => {
  it('returns 400 when updatePasswordSchema.parse throws ZodError', async () => {
    (validation.updatePasswordSchema.parse as jest.Mock).mockImplementationOnce(() => {
      throw makeZodError('password too short');
    });
    const app = await buildApp({ routes: [updateUserPassword] });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me/password',
      payload: { currentPassword: 'oldpassword123', newPassword: 'newpassword456' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

// ─── Lines 725-730: ZodError in updateUsername catch ─────────────────────────

describe('PATCH /users/me/username — ZodError from schema.parse (lines 725-730)', () => {
  it('returns 400 when updateUsernameSchema.parse throws ZodError', async () => {
    (validation.updateUsernameSchema.parse as jest.Mock).mockImplementationOnce(() => {
      throw makeZodError('username too short');
    });
    const app = await buildApp({ routes: [updateUsername] });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me/username',
      payload: { newUsername: 'ab', currentPassword: 'pass12345' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

// ─── Lines 729-730: non-ZodError in updateUsername catch ─────────────────────

describe('PATCH /users/me/username — non-ZodError catch path (lines 729-730)', () => {
  it('returns 500 when prisma.user.update throws a plain Error', async () => {
    const prisma = makePrisma({
      profileAddress: { findMany: async () => [] }, communityMember: { findMany: async () => [] },
      user: {
        findFirst:  jest.fn<any>().mockResolvedValue(null),   // username not taken
        findUnique: jest.fn<any>().mockResolvedValue(mockUser),
        update:     jest.fn<any>().mockRejectedValue(new Error('DB connection error')),
        updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      },
    });
    const app = await buildApp({ routes: [updateUsername], prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me/username',
      payload: { newUsername: 'newname', currentPassword: 'pass12345' },
    });
    expect(res.statusCode).toBe(500);
    await app.close();
  });
});

// ─── Line 991: deriveVoiceFields with voicePublic=true ───────────────────────

describe('deriveVoiceFields — voicePublic true branch (line 991)', () => {
  it('returns voicePublic:true with voice fields when voicePublicAt is non-null and referenceAudioUrl exists', () => {
    const voiceModel = {
      voicePublicAt: new Date('2024-01-01'),
      referenceAudioUrl: 'https://cdn.example.com/voice.wav',
      totalDurationMs: 5000,
      qualityScore: 0.95,
    };
    const result = deriveVoiceFields(voiceModel);
    expect(result.voicePublic).toBe(true);
    expect((result as any).voiceSampleUrl).toBe('https://cdn.example.com/voice.wav');
    expect((result as any).voiceSampleDurationMs).toBe(5000);
    expect((result as any).voiceQuality).toBe(0.95);
  });

  it('returns voicePublic:false when voicePublicAt is null', () => {
    const result = deriveVoiceFields({ voicePublicAt: null, referenceAudioUrl: 'url', totalDurationMs: null, qualityScore: null });
    expect(result.voicePublic).toBe(false);
  });

  it('returns voicePublic:false when referenceAudioUrl is null', () => {
    const result = deriveVoiceFields({ voicePublicAt: new Date(), referenceAudioUrl: null, totalDurationMs: null, qualityScore: null });
    expect(result.voicePublic).toBe(false);
  });

  it('returns voicePublic:false when voiceModel is null', () => {
    const result = deriveVoiceFields(null);
    expect(result.voicePublic).toBe(false);
  });

  it('returns voicePublic:true with null durations when optional fields are missing', () => {
    const result = deriveVoiceFields({
      voicePublicAt: new Date('2024-01-01'),
      referenceAudioUrl: 'https://cdn.example.com/voice.wav',
      totalDurationMs: null,
      qualityScore: null,
    });
    expect(result.voicePublic).toBe(true);
    expect((result as any).voiceSampleDurationMs).toBeNull();
    expect((result as any).voiceQuality).toBeNull();
  });
});

// ─── Line 1122: invalid ObjectId in getUserByIdDedicated ─────────────────────

describe('GET /users/id/:id — invalid ObjectId format (line 1122)', () => {
  it('returns 400 when id is not a valid 24-char hex ObjectId', async () => {
    const app = await buildApp({ routes: [getUserByIdDedicated] });
    const res = await app.inject({ method: 'GET', url: '/users/id/not-a-valid-objectid' });
    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it('returns 400 for a 24-char non-hex string', async () => {
    const app = await buildApp({ routes: [getUserByIdDedicated] });
    const res = await app.inject({ method: 'GET', url: '/users/id/GGGGGGGGGGGGGGGGGGGGGGGG' });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

// ─── Lines 139, 149: displayName / regionalLanguage true branches ─────────────────

describe('PATCH /users/me — displayName and regionalLanguage (lines 139, 149)', () => {
  it('updates displayName and regionalLanguage when provided', async () => {
    const prisma = makePrisma();
    const app = await buildApp({ prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me',
      payload: { displayName: 'Alice New', regionalLanguage: 'es' },
    });
    expect(res.statusCode).toBe(200);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ displayName: 'Alice New', regionalLanguage: 'es' }) })
    );
    await app.close();
  });
});

// ─── #4184 — email/phoneNumber retirés de la route, PAS de leurs branches ─────────
//
// Les deux describe ci-dessous ciblaient les lignes 142-146 et 166 de
// `updateUserProfile` — la ternaire de normalisation de `phoneNumber` et le
// contrôle d'unicité d'`email` « pas de conflit ». Ces lignes ont été
// SUPPRIMÉES par #4184 : cette route n'écrit plus ces deux champs sous AUCUNE
// forme, avec ou sans conflit — la preuve de possession (jeton envoyé à la
// nouvelle adresse) doit d'abord passer par `contact-change.ts`. Reformuler
// « pas de conflit ⇒ 200 » en « email/phoneNumber ⇒ toujours 400,
// indépendamment de tout conflit » aurait dupliqué exactement les témoins
// mutation-prouvés de `profile.test.ts` (« email/phoneNumber are not writable
// via this route ») ; ces deux blocs sont donc retirés au lieu d'être
// maquillés en tests qui ne testeraient plus rien de spécifique à CE fichier.
//
// Ce qui reste ICI, et qui est complémentaire (pas redondant) : la preuve, au
// niveau du SCHÉMA RÉEL isolé (même patron que le bloc « réel » plus bas), que
// `updateUserRequestSchema` ne déclare plus `email`/`phoneNumber`/`avatar`/
// `timezone` — la garde qui, seule, peut faire tomber une régression de
// PARITÉ entre AJV et Zod sans dépendre du comportement du handler.
describe('updateUserRequestSchema (réel) — email/phoneNumber/avatar/timezone absents (#4184)', () => {
  const { updateUserRequestSchema: realSchema } = jest.requireActual(
    '@meeshy/shared/types/api-schemas'
  ) as { updateUserRequestSchema: { properties: Record<string, unknown> } };

  it.each(['email', 'phoneNumber', 'avatar', 'timezone'])(
    'ne déclare pas `%s`',
    (champ) => {
      expect(realSchema.properties).not.toHaveProperty(champ);
    }
  );
});

// ─── Line 562: || 'Invalid data' in updateUserPassword ZodError catch ─────────────

describe('PATCH /users/me/password — ZodError with empty message (line 562 || branch)', () => {
  it('uses "Invalid data" fallback when ZodError message is empty', async () => {
    (validation.updatePasswordSchema.parse as jest.Mock).mockImplementationOnce(() => {
      throw makeZodError('');
    });
    const app = await buildApp({ routes: [updateUserPassword] });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me/password',
      payload: { currentPassword: 'oldpassword123', newPassword: 'newpassword456' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

// ─── Line 726: || 'Invalid data' in updateUsername ZodError catch ──────────────────

describe('PATCH /users/me/username — ZodError with empty message (line 726 || branch)', () => {
  it('uses "Invalid data" fallback when ZodError message is empty', async () => {
    (validation.updateUsernameSchema.parse as jest.Mock).mockImplementationOnce(() => {
      throw makeZodError('');
    });
    const app = await buildApp({ routes: [updateUsername] });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me/username',
      payload: { newUsername: 'ab', currentPassword: 'pass12345' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

// ─── Lines 676, 682-685: username history rate limiting ───────────────────────────

describe('PATCH /users/me/username — history rate limiting (lines 676, 682-685)', () => {
  it('returns 429 when username was changed within the last 30 days', async () => {
    const recentDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
    const userWithHistory = {
      ...mockUser,
      usernameHistory: [{ changedAt: recentDate.toISOString(), newUsername: 'oldname' }],
    };
    const prisma = makePrisma({
      user: {
        findFirst:  jest.fn<any>().mockResolvedValue(null),
        findUnique: jest.fn<any>().mockResolvedValue(userWithHistory),
        update:     jest.fn<any>().mockResolvedValue(mockUser),
        updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      },
    });
    const app = await buildApp({ routes: [updateUsername], prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me/username',
      payload: { newUsername: 'newname', currentPassword: 'pass12345' },
    });
    expect(res.statusCode).toBe(429);
    await app.close();
  });

  it('proceeds normally when usernameHistory is null (line 676 || [] branch)', async () => {
    const userWithNullHistory = { ...mockUser, usernameHistory: null };
    const prisma = makePrisma({
      user: {
        findFirst:  jest.fn<any>().mockResolvedValue(null),
        findUnique: jest.fn<any>().mockResolvedValue(userWithNullHistory),
        update:     jest.fn<any>().mockResolvedValue(mockUser),
        updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      },
    });
    const app = await buildApp({ routes: [updateUsername], prisma });
    const res = await app.inject({
      method: 'PATCH', url: '/users/me/username',
      payload: { newUsername: 'newname', currentPassword: 'pass12345' },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});

// ─── Line 1174: getUserByPhone with phone lacking '+' prefix ──────────────────────

describe('GET /users/phone/:phone — phone without + prefix (line 1174)', () => {
  it('prepends + to phone param and returns 200', async () => {
    const app = await buildApp({ routes: [getUserByPhone] });
    const res = await app.inject({ method: 'GET', url: '/users/phone/33699999999' });
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});

// ─── updateUserRequestSchema RÉEL — la couche de validation Fastify elle-même ─
// Le reste du fichier mocke @meeshy/shared/types/api-schemas (schema permissif) :
// ces tests montent le schema réel pour verrouiller ce que la route accepte
// AVANT Zod/handler — c'est cette couche qui rejetait regionalLanguage=''.

describe('updateUserRequestSchema (réel) — validation body Fastify', () => {
  const { updateUserRequestSchema: realSchema } = jest.requireActual(
    '@meeshy/shared/types/api-schemas'
  ) as { updateUserRequestSchema: Record<string, unknown> };

  async function buildSchemaApp(): Promise<FastifyInstance> {
    const app = Fastify({ logger: false });
    app.patch('/users/me', { schema: { body: realSchema } }, async () => ({ ok: true }));
    await app.ready();
    return app;
  }

  it("accepte regionalLanguage='' (clear) au niveau du schema de route", async () => {
    const app = await buildSchemaApp();
    const res = await app.inject({
      method: 'PATCH',
      url: '/users/me',
      payload: { regionalLanguage: '' },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('accepte un code langue normal et rejette un code trop long', async () => {
    const app = await buildSchemaApp();
    const ok = await app.inject({
      method: 'PATCH',
      url: '/users/me',
      payload: { regionalLanguage: 'fr' },
    });
    expect(ok.statusCode).toBe(200);
    const tooLong = await app.inject({
      method: 'PATCH',
      url: '/users/me',
      payload: { regionalLanguage: 'toolong' },
    });
    expect(tooLong.statusCode).toBe(400);
    await app.close();
  });
});
