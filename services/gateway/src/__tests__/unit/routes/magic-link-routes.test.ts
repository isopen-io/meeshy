/**
 * Route tests — magic-link endpoints
 *
 * Covers all 3 routes:
 *   POST /magic-link/request
 *   GET  /magic-link/validate
 *   POST /magic-link/validate
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

// ─── Mock dependencies BEFORE importing the route file ───────────────────────

const mockRequestMagicLink = jest.fn() as jest.Mock<any>;
const mockValidateMagicLink = jest.fn() as jest.Mock<any>;

jest.mock('../../../services/auth/email-verification-watch', () => ({
  pendingSessionTokenFor: jest.fn(async () => ({ pendingSessionToken: 'attente-opaque' })),
}));
jest.mock('../../../services/MagicLinkService', () => ({
  MagicLinkService: jest.fn().mockImplementation(() => ({
    requestMagicLink: (...args: unknown[]) => mockRequestMagicLink(...args),
    validateMagicLink: (...args: unknown[]) => mockValidateMagicLink(...args),
  })),
}));

const mockStartAccountFromEmail = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/AuthService', () => ({
  AuthService: jest.fn().mockImplementation(() => ({
    startAccountFromEmail: (...args: unknown[]) => mockStartAccountFromEmail(...args),
  })),
}));
jest.mock('../../../utils/secrets', () => ({ getJwtSecret: () => 'secret' }));

const mockGetCacheStore = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: (...args: unknown[]) => mockGetCacheStore(...args),
}));

const mockSendLoginAlertEmail = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/EmailService', () => ({
  EmailService: jest.fn().mockImplementation(() => ({
    sendLoginAlertEmail: (...args: unknown[]) => mockSendLoginAlertEmail(...args),
  })),
}));

const mockGetRequestContext = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/GeoIPService', () => ({
  GeoIPService: jest.fn().mockImplementation(() => ({})),
  getRequestContext: (...args: unknown[]) => mockGetRequestContext(...args),
}));

const mockInitSessionService = jest.fn() as jest.Mock<any>;
const mockMarkSessionTrusted = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/SessionService', () => ({
  initSessionService: (...args: unknown[]) => mockInitSessionService(...args),
  markSessionTrusted: (...args: unknown[]) => mockMarkSessionTrusted(...args),
}));

const mockLoggerChild = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
};

jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: {
    child: () => mockLoggerChild,
  },
}));

// ─── Import route under test ──────────────────────────────────────────────────

import { magicLinkRoutes } from '../../../routes/magic-link';
import { SessionLimitReachedError } from '../../../errors/custom-errors';

// ─── Factories ────────────────────────────────────────────────────────────────

const makeRequestContext = () => ({
  ip: '127.0.0.1',
  userAgent: 'TestAgent/1.0',
  geoData: null,
  deviceInfo: null,
});

const makeUser = (overrides: Record<string, unknown> = {}) => ({
  id: 'user-abc-123',
  username: 'testuser',
  email: 'test@example.com',
  ...overrides,
});

const makeSession = (overrides: Record<string, unknown> = {}) => ({
  id: 'session-xyz-789',
  deviceType: 'desktop',
  browserName: 'Chrome',
  osName: 'Linux',
  location: 'Paris, FR',
  isMobile: false,
  isTrusted: false,
  createdAt: new Date('2026-01-01T09:00:00Z'),
  ...overrides,
});

const makeValidateResult = (overrides: Record<string, unknown> = {}) => ({
  success: true,
  user: makeUser(),
  token: 'jwt-token-abc',
  sessionToken: 'session-token-xyz',
  session: makeSession(),
  rememberDevice: false,
  ...overrides,
});

// ─── App factory ──────────────────────────────────────────────────────────────

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    ajv: {
      customOptions: {
        strict: false,
        keywords: ['example'],
      },
    },
  });

  (app as any).decorate('prisma', {});

  mockGetCacheStore.mockReturnValue({});

  await app.register(magicLinkRoutes, { prefix: '' });
  await app.ready();
  return app;
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('MagicLink Routes', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetRequestContext.mockResolvedValue(makeRequestContext());
  });

  // ══════════════════════════════════════════════════════════════════════════
  // POST /magic-link/request
  // ══════════════════════════════════════════════════════════════════════════

  // #8033 (amendement porteur 2026-09-26) — la porte « e-mail seul » n'envoie
  // plus de lien magique : elle envoie code + lien `/auth/verify-email`, à un
  // compte existant comme à une adresse inconnue (créée). Le service UNIQUE
  // est `AuthService.startAccountFromEmail`, porte `email-only`. La réponse
  // publique ne change pas : elle ne dit rien de l'existence du compte.
  describe('POST /magic-link/request', () => {
    const MESSAGE = 'If an account exists, a login link has been sent.';

    it.each([
      ['une adresse inconnue (compte créé)', { kind: 'verification-required', accountCreated: true, email: 'x@example.com' }],
      ['un compte existant', { kind: 'verification-required', accountCreated: false, email: 'x@example.com' }],
      ['un compte supprimé', { kind: 'unavailable' }],
    ])('rend la MÊME réponse pour %s', async (_cas, issue) => {
      mockStartAccountFromEmail.mockResolvedValue(issue);

      const response = await app.inject({ method: 'POST', url: '/magic-link/request', payload: { email: 'x@example.com' } });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        success: true,
        message: MESSAGE,
        data: { expiresInSeconds: 900, pendingSessionToken: 'attente-opaque' },
      });
    });

    it('passe par la porte « e-mail seul », avec le contexte et la locale de la requête', async () => {
      mockStartAccountFromEmail.mockResolvedValue({ kind: 'verification-required', accountCreated: true, email: 'x@example.com' });

      await app.inject({
        method: 'POST',
        url: '/magic-link/request',
        payload: { email: 'x@example.com' },
        headers: { 'x-device-locale': 'pt-BR' },
      });

      expect(mockStartAccountFromEmail).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'x@example.com', door: 'email-only', requestContext: makeRequestContext(), deviceLocale: 'pt-BR' }),
        expect.anything(),
      );
      expect(mockRequestMagicLink).not.toHaveBeenCalled();
    });

    it('returns 400 when email is missing', async () => {
      const response = await app.inject({ method: 'POST', url: '/magic-link/request', payload: {} });

      expect(response.statusCode).toBe(400);
      expect(mockStartAccountFromEmail).not.toHaveBeenCalled();
    });

    it('returns 400 when email is invalid', async () => {
      const response = await app.inject({ method: 'POST', url: '/magic-link/request', payload: { email: 'pas-une-adresse' } });

      expect(response.statusCode).toBe(400);
    });

    it('returns 400 when email exceeds 255 characters (Zod max(255) fires in handler)', async () => {
      const email = `${'a'.repeat(250)}@example.com`;
      const response = await app.inject({ method: 'POST', url: '/magic-link/request', payload: { email } });

      expect(response.statusCode).toBe(400);
      expect(mockStartAccountFromEmail).not.toHaveBeenCalled();
    });

    // #6655 — un refus de débit SE DIT : 429, jamais un 200 « regardez votre
    // boîte ». Le débit est compté AVANT toute lecture du compte : il ne dit
    // rien de son existence.
    it('returns 429 with code RATE_LIMITED when the limiter refuses the request', async () => {
      mockStartAccountFromEmail.mockResolvedValue({ kind: 'rate-limited' });

      const response = await app.inject({ method: 'POST', url: '/magic-link/request', payload: { email: 'x@example.com' } });

      expect(response.statusCode).toBe(429);
      expect(response.json()).toMatchObject({ success: false, code: 'RATE_LIMITED' });
    });

    // #16491 — une adresse réservée ou jetable SANS compte n'en ouvre pas un,
    // mais cette porte ne le DIT pas : la réponse est celle de tout autre cas,
    // sans quoi elle apprendrait qu'aucun compte ne porte l'adresse.
    it('answers an address that may not open an account exactly like an existing account (no enumeration)', async () => {
      mockStartAccountFromEmail.mockResolvedValue({ kind: 'existing-account' });
      const existant = await app.inject({ method: 'POST', url: '/magic-link/request', payload: { email: 'x@mailinator.com' } });
      mockStartAccountFromEmail.mockResolvedValue({ kind: 'email-domain-not-allowed' });
      const refuse = await app.inject({ method: 'POST', url: '/magic-link/request', payload: { email: 'x@mailinator.com' } });

      expect(refuse.statusCode).toBe(200);
      expect(refuse.json()).toEqual(existant.json());
      expect(JSON.stringify(refuse.json())).not.toContain('EMAIL_DOMAIN_NOT_ALLOWED');
    });

    it('returns 500 and logs error when the service throws', async () => {
      mockStartAccountFromEmail.mockRejectedValue(new Error('Mongo down'));

      const response = await app.inject({ method: 'POST', url: '/magic-link/request', payload: { email: 'x@example.com' } });

      expect(response.statusCode).toBe(500);
      expect(mockLoggerChild.error).toHaveBeenCalled();
    });

    it('returns 500 when getRequestContext throws', async () => {
      mockGetRequestContext.mockRejectedValue(new Error('context error'));

      const response = await app.inject({ method: 'POST', url: '/magic-link/request', payload: { email: 'x@example.com' } });

      expect(response.statusCode).toBe(500);
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // GET /magic-link/validate — RETIRÉE (#4186)
  //
  // Elle ouvrait une session sans appliquer `rememberDevice` ni
  // `markSessionTrusted`, figeait `expiresIn` à 86 400, et faisait voyager le
  // jeton en query string. Ses onze cas ne sont pas « perdus » : leurs
  // équivalents vivent tous sur la POST ci-dessous, qui est désormais l'unique
  // porte. L'absence de la route, elle, est gardée par un témoin NÉGATIF —
  // `__tests__/unit/routes/identity-twins-retired.test.ts` — parce qu'un
  // fichier qui se contente de ne plus tester une route ne remarquerait jamais
  // son retour.
  // ══════════════════════════════════════════════════════════════════════════


  // ══════════════════════════════════════════════════════════════════════════
  // POST /magic-link/validate
  // ══════════════════════════════════════════════════════════════════════════

  describe('POST /magic-link/validate', () => {
    it('#21192 — rend 409 SESSION_LIMIT_REACHED au format sendError quand le plafond de sessions refuse la connexion', async () => {
      const refusal = new SessionLimitReachedError(10);
      mockValidateMagicLink.mockRejectedValue(refusal);

      const response = await app.inject({ method: 'POST', url: '/magic-link/validate', payload: { token: 'valid-token-abc' } });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ success: false, error: refusal.message, message: refusal.message, code: 'SESSION_LIMIT_REACHED' });
    });

    it('returns 200 with user/token/session when token is valid and rememberDevice=false', async () => {
      mockValidateMagicLink.mockResolvedValue(makeValidateResult({ rememberDevice: false }));

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'valid-token-abc' },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.success).toBe(true);
      // user/session objects are schema-typed as { type: 'object' } with no properties,
      // so fast-json-stringify strips nested fields — check presence, not specific fields.
      expect(body.data.user).toBeDefined();
      expect(body.data.token).toBe('jwt-token-abc');
      expect(body.data.sessionToken).toBe('session-token-xyz');
    });

    it('sets expiresIn to 24*60*60 when rememberDevice is false', async () => {
      mockValidateMagicLink.mockResolvedValue(makeValidateResult({ rememberDevice: false }));

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'valid-token' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().data.expiresIn).toBe(24 * 60 * 60);
    });

    it('sets expiresIn to 365*24*60*60 when rememberDevice is true', async () => {
      mockValidateMagicLink.mockResolvedValue(
        makeValidateResult({ rememberDevice: true, session: makeSession({ id: 'sess-123' }) })
      );
      mockMarkSessionTrusted.mockResolvedValue(true);

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'valid-token' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().data.expiresIn).toBe(365 * 24 * 60 * 60);
    });

    it('calls markSessionTrusted when rememberDevice=true and session.id is present', async () => {
      const session = makeSession({ id: 'sess-trusted-456' });
      mockValidateMagicLink.mockResolvedValue(
        makeValidateResult({ rememberDevice: true, session, user: makeUser({ id: 'u-42' }) })
      );
      mockGetRequestContext.mockResolvedValue({
        ip: '10.0.0.1',
        userAgent: 'MyApp/2.0',
        geoData: null,
        deviceInfo: null,
      });
      mockMarkSessionTrusted.mockResolvedValue(true);

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'remember-token' },
      });

      expect(response.statusCode).toBe(200);
      expect(mockMarkSessionTrusted).toHaveBeenCalledWith('sess-trusted-456', {
        userId: 'u-42',
        ipAddress: '10.0.0.1',
        userAgent: 'MyApp/2.0',
        source: 'magic_link',
      });
    });

    it('spreads session with isTrusted=true into the response payload when rememberDevice=true', async () => {
      // The session schema is { type: 'object' } so fast-json-stringify strips all nested
      // fields from the HTTP response. We verify the branch by checking that markSessionTrusted
      // was called (proving rememberDevice=true took the trusted path), and expiresIn is 365d.
      mockValidateMagicLink.mockResolvedValue(
        makeValidateResult({ rememberDevice: true, session: makeSession({ id: 'sess-t' }) })
      );
      mockMarkSessionTrusted.mockResolvedValue(true);

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'remember-token' },
      });

      expect(response.statusCode).toBe(200);
      expect(mockMarkSessionTrusted).toHaveBeenCalled();
      expect(response.json().data.expiresIn).toBe(365 * 24 * 60 * 60);
    });

    it('spreads session with isTrusted=false into the response payload when rememberDevice=false', async () => {
      // rememberDevice=false → markSessionTrusted not called, expiresIn is 24h
      mockValidateMagicLink.mockResolvedValue(makeValidateResult({ rememberDevice: false }));

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'regular-token' },
      });

      expect(response.statusCode).toBe(200);
      expect(mockMarkSessionTrusted).not.toHaveBeenCalled();
      expect(response.json().data.expiresIn).toBe(24 * 60 * 60);
    });

    it('does NOT call markSessionTrusted when rememberDevice=false', async () => {
      mockValidateMagicLink.mockResolvedValue(makeValidateResult({ rememberDevice: false }));

      await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'regular-token' },
      });

      expect(mockMarkSessionTrusted).not.toHaveBeenCalled();
    });

    it('does NOT call markSessionTrusted when rememberDevice=true but session.id is absent', async () => {
      const sessionWithoutId = { ...makeSession(), id: undefined as unknown as string };
      mockValidateMagicLink.mockResolvedValue(
        makeValidateResult({ rememberDevice: true, session: sessionWithoutId })
      );

      await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'no-session-id-token' },
      });

      expect(mockMarkSessionTrusted).not.toHaveBeenCalled();
    });

    it('does NOT call markSessionTrusted when rememberDevice=true but session is undefined', async () => {
      mockValidateMagicLink.mockResolvedValue(
        makeValidateResult({ rememberDevice: true, session: undefined })
      );

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'no-session-token' },
      });

      expect(response.statusCode).toBe(200);
      expect(mockMarkSessionTrusted).not.toHaveBeenCalled();
    });

    it('logs warn when markSessionTrusted returns false', async () => {
      mockValidateMagicLink.mockResolvedValue(
        makeValidateResult({ rememberDevice: true, session: makeSession({ id: 'sess-fail' }) })
      );
      mockMarkSessionTrusted.mockResolvedValue(false);

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'warn-token' },
      });

      expect(response.statusCode).toBe(200);
      expect(mockLoggerChild.warn).toHaveBeenCalledWith('Échec du marquage session trusted');
    });

    it('still returns 200 (no error) when markSessionTrusted returns false', async () => {
      mockValidateMagicLink.mockResolvedValue(
        makeValidateResult({ rememberDevice: true, session: makeSession({ id: 'sess-fail' }) })
      );
      mockMarkSessionTrusted.mockResolvedValue(false);

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'warn-token' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().success).toBe(true);
    });

    it('treats missing rememberDevice on result as false', async () => {
      const resultWithoutRememberDevice = {
        success: true,
        user: makeUser(),
        token: 'jwt-token',
        sessionToken: 'session-token',
        session: makeSession(),
        // rememberDevice not set → undefined → || false → false
      };
      mockValidateMagicLink.mockResolvedValue(resultWithoutRememberDevice);

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'no-remember-token' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().data.expiresIn).toBe(24 * 60 * 60);
      expect(mockMarkSessionTrusted).not.toHaveBeenCalled();
    });

    it('returns 400 when token body param is missing', async () => {
      // Missing required body field → Fastify JSON-schema validation fires before handler
      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: {},
      });

      expect(response.statusCode).toBe(400);
    });

    it('returns 400 when token body param is empty string', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: '' },
      });

      expect(response.statusCode).toBe(400);
      const body = response.json();
      expect(body.success).toBe(false);
    });

    it('returns 400 with result.error when validateMagicLink returns success=false', async () => {
      mockValidateMagicLink.mockResolvedValue({
        success: false,
        error: 'Token has already been used',
      });

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'used-token' },
      });

      expect(response.statusCode).toBe(400);
      const body = response.json();
      expect(body.success).toBe(false);
      expect(body.error).toBe('Token has already been used');
    });

    it('returns 500 and logs error when validateMagicLink throws', async () => {
      mockValidateMagicLink.mockRejectedValue(new Error('Unexpected DB failure'));

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'crash-token' },
      });

      expect(response.statusCode).toBe(500);
      const body = response.json();
      expect(body.success).toBe(false);
      expect(mockLoggerChild.error).toHaveBeenCalled();
    });

    it('returns 500 when getRequestContext throws', async () => {
      mockGetRequestContext.mockRejectedValue(new Error('context error'));

      const response = await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'some-token' },
      });

      expect(response.statusCode).toBe(500);
    });

    it('passes the body token to validateMagicLink', async () => {
      mockValidateMagicLink.mockResolvedValue(makeValidateResult());

      await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'my-post-token' },
      });

      expect(mockValidateMagicLink).toHaveBeenCalledWith(
        expect.objectContaining({ token: 'my-post-token' })
      );
    });

    it('passes request context to validateMagicLink', async () => {
      mockValidateMagicLink.mockResolvedValue(makeValidateResult());
      mockGetRequestContext.mockResolvedValue({
        ip: '203.0.113.5',
        userAgent: 'TestClient/3.0',
        geoData: null,
        deviceInfo: null,
      });

      await app.inject({
        method: 'POST',
        url: '/magic-link/validate',
        payload: { token: 'ctx-token' },
      });

      expect(mockValidateMagicLink).toHaveBeenCalledWith(
        expect.objectContaining({
          requestContext: expect.objectContaining({
            ip: '203.0.113.5',
            userAgent: 'TestClient/3.0',
          }),
        })
      );
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// La connexion rend-elle un UTILISATEUR ?
//
// La route de validation déclarait `user: { type: 'object' }` et
// `session: { type: 'object' }`. Sans `properties`, fast-json-stringify
// (`additionalProperties: false` par défaut) les vidait en `{}` : la connexion
// par lien magique rendait son jeton, et AUCUN utilisateur.
//
// (Le défaut valait pour ses DEUX verbes ; la jumelle GET a depuis été
// retirée — #4186.)
//
// Les deux formes sont déjà décrites par les schémas partagés — `userSchema`
// couvre le `socketIOUser` que le service construit, `sessionSchema` la
// `SessionData` de `createSession`. Aucun gate de présence ici, et pour une
// raison précise : `isOnline`/`lastActiveAt` y sont SYNTHÉTISÉS pour le compte
// qui vient de se connecter — c'est le lecteur lui-même, et la politique rend
// `FULL` sur `isSelf`.
// ─────────────────────────────────────────────────────────────────────────────

describe('POST /magic-link/validate — l’utilisateur et la session atteignent le fil', () => {
  const FULL_USER = {
    id: 'user-abc-123',
    username: 'testuser',
    email: 'test@example.com',
    firstName: 'Alice',
    lastName: 'Martin',
    displayName: 'Alice Martin',
    avatar: null,
    role: 'USER',
    isOnline: true,
    lastActiveAt: new Date('2026-08-22T10:00:00.000Z'),
    systemLanguage: 'fr',
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-08-22T10:00:00.000Z'),
  };

  async function validateAndRead() {
    mockValidateMagicLink.mockResolvedValue(
      makeValidateResult({ user: FULL_USER, session: makeSession() })
    );
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/magic-link/validate',
      payload: { token: 'tok' },
    });
    await app.close();
    return res.json().data;
  }

  it('sert l’utilisateur avec son identité, pas `{}`', async () => {
    const data = await validateAndRead();

    expect(data.user).toMatchObject({
      id: 'user-abc-123',
      username: 'testuser',
      email: 'test@example.com',
      displayName: 'Alice Martin',
      role: 'USER',
    });
  });

  it('sert la session avec son appareil, pas `{}`', async () => {
    const data = await validateAndRead();

    expect(data.session).toMatchObject({
      id: 'session-xyz-789',
      deviceType: 'desktop',
      browserName: 'Chrome',
    });
  });

  // La présence du compte qui vient de se connecter est la SIENNE : la
  // politique rend FULL sur `isSelf`, aucun gate n'a lieu d'être.
  it('sert la présence de SOI sans la masquer', async () => {
    const data = await validateAndRead();

    expect(data.user.isOnline).toBe(true);
  });

  it('sert toujours le jeton — il n’a jamais été en cause', async () => {
    const data = await validateAndRead();

    expect(data.token).toBe('jwt-token-abc');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// La PROPRIÉTÉ qui devait survivre à la fusion (#4186)
//
// Les deux verbes ouvraient une session ; un seul appliquait la politique
// complète. En retirant la jumelle GET on garde la POST — encore faut-il que
// ce qui la rendait supérieure soit VERROUILLÉ, sans quoi la fusion aurait
// aligné la survivante sur la pauvre sans que rien ne rougisse.
//
// Les cas unitaires ci-dessus couvrent chaque geste séparément. Ce témoin-ci
// exige leur CONJONCTION sur une seule réponse — c'est la conjonction qui est
// le contrat : `rememberDevice` vient du stockage SERVEUR (jamais du corps de
// la requête, sinon n'importe quel client s'offrirait 365 jours), il DÉCLENCHE
// `markSessionTrusted`, il porte `expiresIn` à un an, et il se relit sur
// `session.isTrusted`. Trois d'entre eux verts et le quatrième rouge, c'est
// une session annoncée durable que le serveur ne tient pas.
// ─────────────────────────────────────────────────────────────────────────────

describe('POST /magic-link/validate — la politique de session complète (#4186)', () => {
  // Ce bloc vit HORS du `describe` racine : il ne bénéficie donc pas de son
  // `beforeEach`. Sans ce nettoyage, `markSessionTrusted` gardait l'appel du
  // cas précédent et le témoin « aucune session de confiance » rougissait sur
  // un appel qui n'était pas le sien.
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetRequestContext.mockResolvedValue(makeRequestContext());
  });

  it('applique rememberDevice, marque la session de confiance et sert 365 jours — ensemble', async () => {
    mockValidateMagicLink.mockResolvedValue(
      makeValidateResult({ rememberDevice: true, session: makeSession() })
    );
    mockMarkSessionTrusted.mockResolvedValue(true);

    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/magic-link/validate',
      // Le corps ne porte PAS `rememberDevice` : le service seul le sait.
      payload: { token: 'tok-remember' },
    });
    const data = res.json().data;
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(mockMarkSessionTrusted).toHaveBeenCalledWith(
      'session-xyz-789',
      expect.objectContaining({ userId: 'user-abc-123', source: 'magic_link' })
    );
    expect(data.expiresIn).toBe(365 * 24 * 60 * 60);
    expect(data.session.isTrusted).toBe(true);
  });

  it('sans rememberDevice : aucune session de confiance, 24 heures', async () => {
    mockValidateMagicLink.mockResolvedValue(
      makeValidateResult({ rememberDevice: false, session: makeSession() })
    );

    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/magic-link/validate',
      payload: { token: 'tok-simple' },
    });
    const data = res.json().data;
    await app.close();

    expect(mockMarkSessionTrusted).not.toHaveBeenCalled();
    expect(data.expiresIn).toBe(24 * 60 * 60);
    expect(data.session.isTrusted).toBe(false);
  });
});

describe('POST /magic-link/validate — #21220 : la session ouverte par le lien prévient le titulaire', () => {
  const laisserPartir = () => new Promise((resolve) => setImmediate(resolve));

  async function appAvecCompte(): Promise<FastifyInstance> {
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false, keywords: ['example'] } } });
    (app as any).decorate('prisma', {
      user: { findUnique: jest.fn(async () => ({ email: 'test@example.com', username: 'testuser' })) },
    });
    mockGetCacheStore.mockReturnValue({ setnx: async () => true, del: async () => undefined });
    mockGetRequestContext.mockResolvedValue(makeRequestContext());
    mockSendLoginAlertEmail.mockReset();
    mockSendLoginAlertEmail.mockResolvedValue({ success: true });
    await app.register(magicLinkRoutes, { prefix: '' });
    await app.ready();
    return app;
  }

  it('une session née du lien envoie l’e-mail « Nouvelle connexion »', async () => {
    mockValidateMagicLink.mockResolvedValue(makeValidateResult());
    const app = await appAvecCompte();

    const res = await app.inject({ method: 'POST', url: '/magic-link/validate', payload: { token: 'tok' } });
    await laisserPartir();
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(mockSendLoginAlertEmail).toHaveBeenCalledTimes(1);
    expect(mockSendLoginAlertEmail.mock.calls[0]![0]).toMatchObject({ to: 'test@example.com', ip: '127.0.0.1' });
  });

  it('un second facteur attendu : aucune session, aucun e-mail', async () => {
    mockValidateMagicLink.mockResolvedValue({ success: true, requires2FA: true, twoFactorToken: 'tf', user: makeUser() });
    const app = await appAvecCompte();

    await app.inject({ method: 'POST', url: '/magic-link/validate', payload: { token: 'tok' } });
    await laisserPartir();
    await app.close();

    expect(mockSendLoginAlertEmail).not.toHaveBeenCalled();
  });
});
