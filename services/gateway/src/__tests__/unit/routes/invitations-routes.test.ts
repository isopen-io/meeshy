/**
 * Route tests — POST /invitations/email
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

// ─── Mocks ───────────────────────────────────────────────────────────────────

jest.mock('../../../utils/logger', () => ({
  ...(jest.requireActual('../../../utils/logger') as object),
  logError: jest.fn(),
}));

// ─── Import route under test ──────────────────────────────────────────────────

import { invitationRoutes } from '../../../routes/invitations';

// ─── Factories ────────────────────────────────────────────────────────────────

const USER_ID = '507f1f77bcf86cd799439011';
const AUTH_HEADER = { authorization: 'Bearer valid-token' };

type PrismaOverrides = {
  user?: Record<string, unknown> | null;
  existingUser?: { id: string } | null;
};

function makePrisma(overrides: PrismaOverrides = {}) {
  const {
    user = { displayName: 'Alice', username: 'alice', avatar: null, systemLanguage: 'fr' },
    existingUser = null,
  } = overrides;

  return {
    user: {
      findUnique: jest.fn().mockResolvedValue(user),
      findFirst: jest.fn().mockResolvedValue(existingUser),
    },
    affiliateToken: {
      // Jamais pris — laisse `generateUniqueAffiliateToken` aboutir au premier essai.
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'affiliate-token-id', token: 'aff_test1234' }),
    },
    emailInvitation: {
      create: jest.fn().mockResolvedValue({ id: 'email-invitation-id' }),
    },
    // #19207 — aucune adresse désinscrite.
    emailInvitationOptOut: { findUnique: jest.fn().mockResolvedValue(null) },
  };
}

type AppOptions = {
  prismaOverrides?: PrismaOverrides;
  withEmailService?: boolean;
  emailServiceRejects?: boolean;
  emailVerified?: boolean;
  withinGrace?: boolean;
};

async function buildApp({
  prismaOverrides = {},
  withEmailService = true,
  emailServiceRejects = false,
  emailVerified = true,
  withinGrace = false,
}: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });

  app.decorate('prisma', makePrisma(prismaOverrides) as unknown);
  app.decorate('authenticate', async (req: Parameters<typeof app.authenticate>[0]) => {
    (req as unknown as Record<string, unknown>).user = { userId: USER_ID };
    // #6437 — la même chose que `createUnifiedAuthMiddleware` pose en
    // production, seule forme que lit `requireEmailVerification` (montée
    // juste après `fastify.authenticate` sur cette route).
    (req as unknown as Record<string, unknown>).authContext = {
      isAuthenticated: true,
      registeredUser: {
        id: USER_ID,
        emailVerifiedAt: emailVerified ? new Date() : null,
        ...(withinGrace ? { activation: { phase: 'quiet', deadline: '2026-10-30T00:00:00.000Z', missing: ['email'] } } : {}),
      },
    };
  });

  const sendInvitationEmail = emailServiceRejects
    ? jest.fn().mockRejectedValue(new Error('smtp error'))
    : jest.fn().mockResolvedValue(undefined);

  if (withEmailService) {
    (app as unknown as Record<string, unknown>).emailService = { sendInvitationEmail };
  }

  await app.register(invitationRoutes);
  await app.ready();
  return app;
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('POST /invitations/email', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(() => app.close());

  beforeEach(() => jest.clearAllMocks());

  it('returns 201 when invitation is sent successfully (with emailService)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: 'friend@example.com' },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.email).toBe('friend@example.com');
    expect(body.data.sentAt).toBeDefined();
    expect(body.data.invitationUrl).toMatch(/^http:\/\/localhost:3100\/signup\/affiliate\/aff_[A-Za-z0-9]+$/);
  });

  // #6437 — inviter sort du compte vers quelqu'un qui n'est pas encore sur
  // Meeshy : un e-mail non confirmé ne peut plus l'emprunter.
  it('returns 403 EMAIL_NOT_VERIFIED when the sender has not confirmed their e-mail', async () => {
    const appUnverified = await buildApp({ emailVerified: false });

    const res = await appUnverified.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: 'friend@example.com' },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('EMAIL_NOT_VERIFIED');
    await appUnverified.close();
  });

  // #9713 — le délai de grâce ouvre la création de liens, PAS l'invitation par
  // e-mail : elle écrit à une adresse tierce, et reste sous la garde stricte.
  it('stays 403 EMAIL_NOT_VERIFIED for an unproven address even within its grace (#9713)', async () => {
    const appInGrace = await buildApp({ emailVerified: false, withinGrace: true });

    const res = await appInGrace.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: 'friend@example.com' },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('EMAIL_NOT_VERIFIED');
    await appInGrace.close();
  });

  it('persists a dedicated single-use affiliate token and the invitation relation (#3691)', async () => {
    const prisma = makePrisma();
    const appTracked = Fastify({ logger: false });
    appTracked.decorate('prisma', prisma as unknown);
    appTracked.decorate('authenticate', async (req: Parameters<typeof app.authenticate>[0]) => {
      (req as unknown as Record<string, unknown>).user = { userId: USER_ID };
      (req as unknown as Record<string, unknown>).authContext = {
        isAuthenticated: true,
        registeredUser: { id: USER_ID, emailVerifiedAt: new Date() },
      };
    });
    ((appTracked as unknown) as Record<string, unknown>).emailService = { sendInvitationEmail: jest.fn().mockResolvedValue(undefined) };
    await appTracked.register(invitationRoutes);
    await appTracked.ready();

    const res = await appTracked.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: 'friend@example.com' },
    });

    expect(res.statusCode).toBe(201);
    expect(prisma.affiliateToken.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ createdBy: USER_ID, maxUses: 1 }),
    });
    // Jamais l'adresse du destinataire dans le nom — public via /affiliate/validate/:token.
    const affiliateTokenCall = prisma.affiliateToken.create.mock.calls[0][0];
    expect(affiliateTokenCall.data.name).not.toContain('friend@example.com');
    expect(prisma.emailInvitation.create).toHaveBeenCalledWith({
      data: {
        senderId: USER_ID,
        email: 'friend@example.com',
        affiliateTokenId: 'affiliate-token-id',
      },
    });
    await appTracked.close();
  });

  it('returns 503 EMAIL_SERVICE_UNAVAILABLE and writes nothing when emailService is not available', async () => {
    const prisma = makePrisma();
    const appNoEmail = Fastify({ logger: false });
    appNoEmail.decorate('prisma', prisma as unknown);
    appNoEmail.decorate('authenticate', async (req: Parameters<typeof app.authenticate>[0]) => {
      (req as unknown as Record<string, unknown>).user = { userId: USER_ID };
      (req as unknown as Record<string, unknown>).authContext = {
        isAuthenticated: true,
        registeredUser: { id: USER_ID, emailVerifiedAt: new Date() },
      };
    });
    await appNoEmail.register(invitationRoutes);
    await appNoEmail.ready();

    const res = await appNoEmail.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: 'friend@example.com' },
    });

    expect(res.statusCode).toBe(503);
    const body = res.json();
    expect(body.success).toBe(false);
    expect(body.code).toBe('EMAIL_SERVICE_UNAVAILABLE');
    expect(prisma.affiliateToken.create).not.toHaveBeenCalled();
    expect(prisma.emailInvitation.create).not.toHaveBeenCalled();
    await appNoEmail.close();
  });

  it('trims and lowercases the address before validating, looking up and storing it', async () => {
    const prisma = makePrisma();
    const appNorm = Fastify({ logger: false });
    appNorm.decorate('prisma', prisma as unknown);
    appNorm.decorate('authenticate', async (req: Parameters<typeof app.authenticate>[0]) => {
      (req as unknown as Record<string, unknown>).user = { userId: USER_ID };
      (req as unknown as Record<string, unknown>).authContext = {
        isAuthenticated: true,
        registeredUser: { id: USER_ID, emailVerifiedAt: new Date() },
      };
    });
    (appNorm as unknown as Record<string, unknown>).emailService = { sendInvitationEmail: jest.fn().mockResolvedValue(undefined) };
    await appNorm.register(invitationRoutes);
    await appNorm.ready();

    const res = await appNorm.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: '  Friend@Example.COM ' },
    });

    expect(res.statusCode).toBe(201);
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { email: { equals: 'friend@example.com', mode: 'insensitive' } },
      select: { id: true },
    });
    expect(prisma.emailInvitation.create.mock.calls[0][0].data.email).toBe('friend@example.com');
    await appNorm.close();
  });

  it('returns 404 when the authenticated user is not found', async () => {
    const appNoUser = await buildApp({ prismaOverrides: { user: null } });

    const res = await appNoUser.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: 'friend@example.com' },
    });

    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body.success).toBe(false);
    expect(body.code).toBe('USER_NOT_FOUND');
    await appNoUser.close();
  });

  it('returns 409 when the invitee is already a Meeshy user', async () => {
    const appExisting = await buildApp({
      prismaOverrides: { existingUser: { id: 'existing-id' } },
    });

    const res = await appExisting.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: 'already@meeshy.com' },
    });

    expect(res.statusCode).toBe(409);
    const body = res.json();
    expect(body.success).toBe(false);
    expect(body.code).toBe('USER_ALREADY_EXISTS');
    await appExisting.close();
  });

  it('returns 400 when the email address is invalid', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: 'not-an-email' },
    });

    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.success).toBe(false);
    expect(body.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 when the body has no email field', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().success).toBe(false);
  });

  it('uses username as senderName when displayName is null', async () => {
    const appNoDisplayName = await buildApp({
      prismaOverrides: {
        user: { displayName: null, username: 'alice_username', avatar: null, systemLanguage: 'fr' },
      },
    });

    const sendInvitationEmail = (
      (appNoDisplayName as unknown as Record<string, { sendInvitationEmail: jest.Mock }>).emailService
    )?.sendInvitationEmail;

    const res = await appNoDisplayName.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: 'friend@example.com' },
    });

    expect(res.statusCode).toBe(201);
    if (sendInvitationEmail) {
      expect(sendInvitationEmail).toHaveBeenCalledWith(
        expect.objectContaining({ senderName: 'alice_username' })
      );
    }
    await appNoDisplayName.close();
  });

  it('uses systemLanguage fr fallback when null', async () => {
    const appNoLang = await buildApp({
      prismaOverrides: {
        user: { displayName: 'Alice', username: 'alice', avatar: null, systemLanguage: null },
      },
    });

    const res = await appNoLang.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: 'friend@example.com' },
    });

    expect(res.statusCode).toBe(201);
    const emailSvc = (appNoLang as unknown as Record<string, { sendInvitationEmail: jest.Mock }>).emailService;
    if (emailSvc?.sendInvitationEmail) {
      expect(emailSvc.sendInvitationEmail).toHaveBeenCalledWith(
        expect.objectContaining({ language: 'fr' })
      );
    }
    await appNoLang.close();
  });

  it('returns 500 when prisma throws unexpectedly', async () => {
    const badPrisma = {
      user: {
        findUnique: jest.fn().mockRejectedValue(new Error('db connection lost')),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };

    const appBad = Fastify({ logger: false });
    appBad.decorate('prisma', badPrisma as unknown);
    appBad.decorate('authenticate', async (req: Parameters<typeof app.authenticate>[0]) => {
      (req as unknown as Record<string, unknown>).user = { userId: USER_ID };
      (req as unknown as Record<string, unknown>).authContext = {
        isAuthenticated: true,
        registeredUser: { id: USER_ID, emailVerifiedAt: new Date() },
      };
    });
    ((appBad as unknown) as Record<string, unknown>).emailService = { sendInvitationEmail: jest.fn().mockResolvedValue(undefined) };
    await appBad.register(invitationRoutes);
    await appBad.ready();

    const res = await appBad.inject({
      method: 'POST',
      url: '/invitations/email',
      headers: AUTH_HEADER,
      payload: { email: 'friend@example.com' },
    });

    expect(res.statusCode).toBe(500);
    expect(res.json().success).toBe(false);
    await appBad.close();
  });
});
