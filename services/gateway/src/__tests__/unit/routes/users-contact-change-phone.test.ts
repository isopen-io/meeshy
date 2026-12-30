/**
 * Unit tests for routes/users/contact-change.ts
 *
 * Covers the phone routes (e-mail: users-contact-change.test.ts):
 *   - initiatePhoneChange    POST /users/me/change-phone
 *   - verifyPhoneChange      POST /users/me/verify-phone-change
 *
 * Uses the mock-fastify pattern (no HTTP layer): registers routes via createMockFastify
 * and calls handlers directly.
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { z } from 'zod';

// ─── Mocks (must be set up before imports) ───────────────────────────────────

jest.mock('../../../utils/logger', () => ({ logError: jest.fn() }));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({
      info: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    })),
  },
}));

jest.mock('../../../utils/normalize', () => ({
  normalizeEmail: jest.fn((e: string) => e.toLowerCase().trim()),
  normalizePhoneNumber: jest.fn((p: string) => p.replace(/\s/g, '')),
}));

const mockSendVerificationCode = jest.fn<any>();
jest.mock('../../../services/SmsService', () => ({
  smsService: { sendVerificationCode: (...a: any[]) => mockSendVerificationCode(...a) },
}));

const mockCacheGet = jest.fn<any>().mockResolvedValue(null);
const mockCacheSet = jest.fn<any>().mockResolvedValue(undefined);
const mockCacheDel = jest.fn<any>().mockResolvedValue(undefined);

const mockGetCacheStore = jest.fn(() => ({
  get: (...a: any[]) => mockCacheGet(...a),
  set: (...a: any[]) => mockCacheSet(...a),
  del: (...a: any[]) => mockCacheDel(...a),
  setnxStrict: async () => true,
  delIfStrict: async () => undefined,
}));

jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: () => mockGetCacheStore(),
}));

jest.mock('@meeshy/shared/types/validation', () => ({
  emailSchema: { parse: (v: any) => v },
}));

// Mock EmailService (dynamically imported in handlers)
const mockSendEmailChangeVerification = jest.fn<any>().mockResolvedValue({ success: true });
jest.mock('../../../services/EmailService', () => ({
  EmailService: jest.fn().mockImplementation(() => ({
    sendEmailChangeVerification: (...a: any[]) => mockSendEmailChangeVerification(...a),
  })),
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import {
  initiatePhoneChange,
  verifyPhoneChange,
} from '../../../routes/users/contact-change';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = 'aabbccddeeff001122334455';

// ─── Factories ────────────────────────────────────────────────────────────────

type RouteHandler = (req: any, reply: any) => Promise<any>;
type RouteReg = { method: string; path: string; handler: RouteHandler; options: any };

function createMockPrisma() {
  const prisma: any = {
    user: { findUnique: jest.fn<any>().mockResolvedValue(null), findFirst: jest.fn<any>().mockResolvedValue(null), update: jest.fn<any>().mockResolvedValue({}) },
    securityEvent: { create: jest.fn<any>().mockResolvedValue({}), findFirst: jest.fn<any>().mockResolvedValue(null) },
    passwordResetToken: { updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    phonePasswordResetToken: { updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    $transaction: jest.fn<any>((cb: any) => cb(prisma)),
  };
  return prisma;
}

function createMockFastify(prisma?: any) {
  const routes: RouteReg[] = [];
  const pr = prisma ?? createMockPrisma();

  const fastify: any = {
    routes,
    prisma: pr,
    log: {
      error: jest.fn(),
      warn: jest.fn(),
      info: jest.fn(),
    },
    authenticate: jest.fn<any>(),
    get: jest.fn<any>((path: string, options: any, handler: RouteHandler) => {
      routes.push({ method: 'GET', path, handler, options });
    }),
    post: jest.fn<any>((path: string, options: any, handler: RouteHandler) => {
      routes.push({ method: 'POST', path, handler, options });
    }),
    put: jest.fn<any>((path: string, options: any, handler: RouteHandler) => {
      routes.push({ method: 'PUT', path, handler, options });
    }),
    patch: jest.fn<any>((path: string, options: any, handler: RouteHandler) => {
      routes.push({ method: 'PATCH', path, handler, options });
    }),
    delete: jest.fn<any>((path: string, options: any, handler: RouteHandler) => {
      routes.push({ method: 'DELETE', path, handler, options });
    }),
  };

  return fastify;
}

function createMockReply() {
  const reply: any = {
    _body: undefined,
    _status: 200,
    status: jest.fn<any>(),
    send: jest.fn<any>((body: any) => {
      reply._body = body;
      return reply;
    }),
  };
  reply.status.mockImplementation((code: number) => {
    reply._status = code;
    return reply;
  });
  return reply;
}

function getRoute(
  fastify: ReturnType<typeof createMockFastify>,
  method: string,
  pathFragment: string
) {
  const r = fastify.routes.find(
    (r: RouteReg) => r.method === method && r.path.includes(pathFragment)
  );
  if (!r) {
    throw new Error(
      `Route ${method} *${pathFragment}* not found in [${fastify.routes
        .map((r: RouteReg) => `${r.method} ${r.path}`)
        .join(', ')}]`
    );
  }
  return r;
}

function makeAuthContext(overrides: Record<string, any> = {}) {
  return {
    isAuthenticated: true,
    registeredUser: true,
    userId: USER_ID,
    ...overrides,
  };
}

function makeRequest(overrides: Record<string, any> = {}) {
  return {
    params: {},
    body: {},
    query: {},
    headers: {},
    authContext: makeAuthContext(),
    ...overrides,
  };
}

function makeUser(overrides: Record<string, any> = {}) {
  return {
    id: USER_ID,
    email: 'old@example.com',
    firstName: 'John',
    lastName: 'Doe',
    displayName: 'John Doe',
    systemLanguage: 'fr',
    phoneNumber: '+33600000000',
    pendingEmail: null,
    pendingEmailVerificationToken: null,
    pendingEmailVerificationExpiry: null,
    pendingPhoneNumber: null,
    pendingPhoneVerificationCode: null,
    pendingPhoneVerificationExpiry: null,
    ...overrides,
  };
}

function setup(prisma?: any) {
  const pr = prisma ?? createMockPrisma();
  const fastify = createMockFastify(pr);
  initiatePhoneChange(fastify);
  verifyPhoneChange(fastify);
  return { fastify, pr, reply: createMockReply() };
}

// ─── POST /users/me/change-phone ─────────────────────────────────────────────

describe('POST /users/me/change-phone (initiatePhoneChange)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSendVerificationCode.mockResolvedValue({ success: true, provider: 'twilio' });
  });

  it('returns 200 on successful phone change initiation', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    pr.user.findUnique.mockResolvedValue(makeUser({ phoneNumber: '+33600000000' }));
    pr.user.findFirst.mockResolvedValue(null);
    pr.user.update.mockResolvedValue({});

    const req = makeRequest({ body: { newPhoneNumber: '+33611111111' } });
    await route.handler(req, reply);

    expect(reply._body).toMatchObject({
      success: true,
      data: expect.objectContaining({
        message: expect.stringContaining('Verification code sent'),
        pendingPhoneNumber: '+33611111111',
      }),
    });
  });

  it('calls prisma.user.update with pending phone data', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    pr.user.findUnique.mockResolvedValue(makeUser({ phoneNumber: '+33600000000' }));
    pr.user.findFirst.mockResolvedValue(null);
    pr.user.update.mockResolvedValue({});

    const req = makeRequest({ body: { newPhoneNumber: '+33611111111' } });
    await route.handler(req, reply);

    expect(pr.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: USER_ID },
        data: expect.objectContaining({
          pendingPhoneNumber: '+33611111111',
          pendingPhoneVerificationCode: expect.any(String),
          pendingPhoneVerificationExpiry: expect.any(Date),
        }),
      })
    );
  });

  it('calls smsService.sendVerificationCode with new phone number', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    pr.user.findUnique.mockResolvedValue(makeUser({ phoneNumber: '+33600000000' }));
    pr.user.findFirst.mockResolvedValue(null);
    pr.user.update.mockResolvedValue({});

    const req = makeRequest({ body: { newPhoneNumber: '+33611111111' } });
    await route.handler(req, reply);

    expect(mockSendVerificationCode).toHaveBeenCalledWith('+33611111111', expect.any(String));
    // Code should be 6 digits
    const code = mockSendVerificationCode.mock.calls[0][1] as string;
    expect(code).toMatch(/^\d{6}$/);
  });

  it('returns 401 when authContext missing', async () => {
    const { fastify, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    const req = makeRequest({ authContext: undefined });
    await route.handler(req, reply);

    expect(reply._status).toBe(401);
  });

  it('returns 401 when isAuthenticated is false', async () => {
    const { fastify, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    const req = makeRequest({ authContext: makeAuthContext({ isAuthenticated: false }) });
    await route.handler(req, reply);

    expect(reply._status).toBe(401);
  });

  it('returns 401 when registeredUser is falsy', async () => {
    const { fastify, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    const req = makeRequest({ authContext: makeAuthContext({ registeredUser: null }) });
    await route.handler(req, reply);

    expect(reply._status).toBe(401);
  });

  it('returns 404 when user not found in DB', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    pr.user.findUnique.mockResolvedValue(null);

    const req = makeRequest({ body: { newPhoneNumber: '+33611111111' } });
    await route.handler(req, reply);

    expect(reply._status).toBe(404);
  });

  it('returns 400 when new phone is same as current', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    pr.user.findUnique.mockResolvedValue(makeUser({ phoneNumber: '+33611111111' }));

    const req = makeRequest({ body: { newPhoneNumber: '+33611111111' } });
    await route.handler(req, reply);

    expect(reply._status).toBe(400);
    expect(reply._body).toMatchObject({ error: expect.stringContaining('different') });
  });

  it('allows phone change when user has no current phone (null)', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    pr.user.findUnique.mockResolvedValue(makeUser({ phoneNumber: null }));
    pr.user.findFirst.mockResolvedValue(null);
    pr.user.update.mockResolvedValue({});

    const req = makeRequest({ body: { newPhoneNumber: '+33611111111' } });
    await route.handler(req, reply);

    // No "same as current" check fires when phoneNumber is null
    expect(reply._body).toMatchObject({ success: true });
  });

  it('returns 400 when phone is already in use by another user', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    pr.user.findUnique.mockResolvedValue(makeUser({ phoneNumber: '+33600000000' }));
    pr.user.findFirst.mockResolvedValue(makeUser({ id: 'another-user' }));

    const req = makeRequest({ body: { newPhoneNumber: '+33699999999' } });
    await route.handler(req, reply);

    expect(reply._status).toBe(400);
    expect(reply._body).toMatchObject({ error: expect.stringContaining('already in use') });
  });

  it('returns 500 when SMS sending fails', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    pr.user.findUnique.mockResolvedValue(makeUser({ phoneNumber: '+33600000000' }));
    pr.user.findFirst.mockResolvedValue(null);
    pr.user.update.mockResolvedValue({});
    mockSendVerificationCode.mockResolvedValue({ success: false, error: 'SMS gateway error' });

    const req = makeRequest({ body: { newPhoneNumber: '+33611111111' } });
    await route.handler(req, reply);

    expect(reply._status).toBe(500);
    expect(reply._body).toMatchObject({ error: expect.stringContaining('Failed to send') });
  });

  it('returns 400 on Zod validation error (phone too short)', async () => {
    const { fastify, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    const req = makeRequest({ body: { newPhoneNumber: '123' } }); // min 10 chars
    await route.handler(req, reply);

    expect(reply._status).toBe(400);
    expect(reply._body).toMatchObject({ success: false });
  });

  it('returns 500 on unexpected DB error', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'change-phone');

    pr.user.findUnique.mockRejectedValue(new Error('DB error'));

    const req = makeRequest({ body: { newPhoneNumber: '+33611111111' } });
    await route.handler(req, reply);

    expect(reply._status).toBe(500);
  });
});

// ─── POST /users/me/verify-phone-change ──────────────────────────────────────

describe('POST /users/me/verify-phone-change (verifyPhoneChange)', () => {
  beforeEach(() => jest.clearAllMocks());

  function makeCodePair() {
    const crypto = require('crypto');
    const code = '123456';
    const hash = crypto.createHash('sha256').update(code).digest('hex');
    return { code, hash };
  }

  it('returns 200 on successful phone verification', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');
    const { code, hash } = makeCodePair();

    const futureDate = new Date(Date.now() + 10 * 60 * 1000);
    pr.user.findUnique.mockResolvedValue(
      makeUser({
        pendingPhoneNumber: '+33611111111',
        pendingPhoneVerificationCode: hash,
        pendingPhoneVerificationExpiry: futureDate,
      })
    );
    pr.user.findFirst.mockResolvedValue(null);
    pr.user.update.mockResolvedValue({});

    const req = makeRequest({ body: { code } });
    await route.handler(req, reply);

    expect(reply._body).toMatchObject({
      success: true,
      data: expect.objectContaining({
        message: expect.stringContaining('Phone number changed successfully'),
        newPhoneNumber: '+33611111111',
      }),
    });
  });

  it('calls prisma.user.update to activate phone change', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');
    const { code, hash } = makeCodePair();

    const futureDate = new Date(Date.now() + 10 * 60 * 1000);
    pr.user.findUnique.mockResolvedValue(
      makeUser({
        pendingPhoneNumber: '+33611111111',
        pendingPhoneVerificationCode: hash,
        pendingPhoneVerificationExpiry: futureDate,
      })
    );
    pr.user.findFirst.mockResolvedValue(null);
    pr.user.update.mockResolvedValue({});

    const req = makeRequest({ body: { code } });
    await route.handler(req, reply);

    expect(pr.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: USER_ID, pendingPhoneNumber: '+33611111111', pendingPhoneVerificationCode: hash },
        data: expect.objectContaining({
          phoneNumber: '+33611111111',
          phoneVerifiedAt: expect.any(Date),
          pendingPhoneNumber: null,
          pendingPhoneVerificationCode: null,
          pendingPhoneVerificationExpiry: null,
        }),
      })
    );
  });

  it('returns 401 when authContext missing', async () => {
    const { fastify, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');

    const req = makeRequest({ authContext: undefined });
    await route.handler(req, reply);

    expect(reply._status).toBe(401);
  });

  it('returns 401 when isAuthenticated is false', async () => {
    const { fastify, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');

    const req = makeRequest({ authContext: makeAuthContext({ isAuthenticated: false }) });
    await route.handler(req, reply);

    expect(reply._status).toBe(401);
  });

  it('returns 401 when registeredUser is falsy', async () => {
    const { fastify, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');

    const req = makeRequest({ authContext: makeAuthContext({ registeredUser: false }) });
    await route.handler(req, reply);

    expect(reply._status).toBe(401);
  });

  it('returns 404 when user not found in DB', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');

    pr.user.findUnique.mockResolvedValue(null);

    const req = makeRequest({ body: { code: '123456' } });
    await route.handler(req, reply);

    expect(reply._status).toBe(404);
  });

  it('returns 400 when no pending phone change exists', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');

    pr.user.findUnique.mockResolvedValue(
      makeUser({ pendingPhoneNumber: null, pendingPhoneVerificationCode: null })
    );

    const req = makeRequest({ body: { code: '123456' } });
    await route.handler(req, reply);

    expect(reply._status).toBe(400);
    expect(reply._body).toMatchObject({ error: expect.stringContaining('No pending phone') });
  });

  it('returns 400 when pending phone exists but code is null', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');

    pr.user.findUnique.mockResolvedValue(
      makeUser({ pendingPhoneNumber: '+33611111111', pendingPhoneVerificationCode: null })
    );

    const req = makeRequest({ body: { code: '123456' } });
    await route.handler(req, reply);

    expect(reply._status).toBe(400);
    expect(reply._body).toMatchObject({ error: expect.stringContaining('No pending phone') });
  });

  it('returns 400 when code is invalid (hash mismatch)', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');

    pr.user.findUnique.mockResolvedValue(
      makeUser({
        pendingPhoneNumber: '+33611111111',
        pendingPhoneVerificationCode: 'correct-hash-value',
        pendingPhoneVerificationExpiry: new Date(Date.now() + 10 * 60 * 1000),
      })
    );

    const req = makeRequest({ body: { code: '999999' } }); // wrong code
    await route.handler(req, reply);

    expect(reply._status).toBe(400);
    expect(reply._body).toMatchObject({ error: expect.stringContaining('Invalid verification code') });
  });

  it('returns 400 when code has expired', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');
    const { code, hash } = makeCodePair();

    const pastDate = new Date(Date.now() - 1000); // 1 second ago
    pr.user.findUnique.mockResolvedValue(
      makeUser({
        pendingPhoneNumber: '+33611111111',
        pendingPhoneVerificationCode: hash,
        pendingPhoneVerificationExpiry: pastDate,
      })
    );

    const req = makeRequest({ body: { code } });
    await route.handler(req, reply);

    expect(reply._status).toBe(400);
    expect(reply._body).toMatchObject({ error: expect.stringContaining('expired') });
  });

  it('returns 400 when pending phone was taken by another user', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');
    const { code, hash } = makeCodePair();

    const futureDate = new Date(Date.now() + 10 * 60 * 1000);
    pr.user.findUnique.mockResolvedValue(
      makeUser({
        pendingPhoneNumber: '+33699999999',
        pendingPhoneVerificationCode: hash,
        pendingPhoneVerificationExpiry: futureDate,
      })
    );
    pr.user.findFirst.mockResolvedValue(makeUser({ id: 'another-user' })); // taken

    const req = makeRequest({ body: { code } });
    await route.handler(req, reply);

    expect(reply._status).toBe(400);
    expect(reply._body).toMatchObject({ error: expect.stringContaining('no longer available') });
  });

  it('returns 400 on Zod validation error (code not 6 digits)', async () => {
    const { fastify, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');

    const req = makeRequest({ body: { code: '12345' } }); // only 5 digits (needs exactly 6)
    await route.handler(req, reply);

    expect(reply._status).toBe(400);
    expect(reply._body).toMatchObject({ success: false });
  });

  it('returns 400 on Zod validation error (code too long)', async () => {
    const { fastify, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');

    const req = makeRequest({ body: { code: '1234567' } }); // 7 digits
    await route.handler(req, reply);

    expect(reply._status).toBe(400);
  });

  it('returns 500 on unexpected DB error', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');

    pr.user.findUnique.mockRejectedValue(new Error('DB error'));

    const req = makeRequest({ body: { code: '123456' } });
    await route.handler(req, reply);

    expect(reply._status).toBe(500);
  });

  it('handles null expiry (no expiry check) when pendingPhoneVerificationExpiry is null', async () => {
    const { fastify, pr, reply } = setup();
    const route = getRoute(fastify, 'POST', 'verify-phone-change');
    const { code, hash } = makeCodePair();

    pr.user.findUnique.mockResolvedValue(
      makeUser({
        pendingPhoneNumber: '+33611111111',
        pendingPhoneVerificationCode: hash,
        pendingPhoneVerificationExpiry: null, // no expiry
      })
    );
    pr.user.findFirst.mockResolvedValue(null);
    pr.user.update.mockResolvedValue({});

    const req = makeRequest({ body: { code } });
    await route.handler(req, reply);

    expect(reply._body).toMatchObject({ success: true });
  });
});
