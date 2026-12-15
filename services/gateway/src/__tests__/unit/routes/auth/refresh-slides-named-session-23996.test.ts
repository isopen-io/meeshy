/**
 * #23996 — une session utilisée ne se ferme plus. Un rafraîchissement RÉUSSI
 * repousse l'échéance de la session que le jeton NOMME, de la durée de sa
 * classe (confiance, application mobile, navigateur). Ce que ces témoins ne
 * prouvent pas : que la base applique le `where` — ils asservissent la
 * REQUÊTE émise, un double ne jugeant aucune clause.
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

const USER_ID = '507f1f77bcf86cd799439011';
const SID = 'sess-nommee';
const TRUSTED_ELSEWHERE = 'sess-de-confiance-ailleurs';
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const mockVerify = jest.fn<any>(() => ({ userId: USER_ID, sid: SID, iat: Math.floor(Date.now() / 1000) }));
jest.mock('jsonwebtoken', () => ({
  verify: (...args: unknown[]) => mockVerify(...args),
  decode: jest.fn().mockReturnValue({ userId: '507f1f77bcf86cd799439011', sid: 'sess-nommee' }),
}));

jest.mock('@meeshy/shared/utils/validation', () => ({
  AuthSchemas: { refreshToken: {}, verifyEmail: {}, resendVerification: {}, sendPhoneCode: {}, verifyPhone: {} },
  SessionSchemas: { validateToken: {} },
  validateSchema: jest.fn((_schema: unknown, data: unknown) => data),
}));

jest.mock('@meeshy/shared/types', () => ({
  ...(jest.requireActual('@meeshy/shared/types/api-schemas') as object),
  refreshTokenRequestSchema: { type: 'object', properties: { token: { type: 'string' }, sessionToken: { type: 'string' } } },
  verifyEmailRequestSchema: { type: 'object', properties: { token: { type: 'string' } } },
  resendVerificationRequestSchema: { type: 'object', properties: { email: { type: 'string' } } },
  sendPhoneCodeRequestSchema: { type: 'object', properties: { phoneNumber: { type: 'string' } } },
  verifyPhoneRequestSchema: { type: 'object', properties: { phoneNumber: { type: 'string' } } },
  validateSessionRequestSchema: { type: 'object', properties: { sessionToken: { type: 'string' } } },
}));

const mockFindTrustedSession = jest.fn<any>(async () => null);
jest.mock('../../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => async () => undefined,
  findTrustedSession: (...args: unknown[]) => mockFindTrustedSession(...args),
}));

jest.mock('../../../../services/notifications/contact-joined', () => ({
  scheduleContactJoinedAnnouncement: jest.fn(),
}));

import { registerMagicLinkRoutes } from '../../../../routes/auth/magic-link';

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const IOS_APP = 'Meeshy-iOS/3.2.1';

type SessionRow = {
  readonly id: string;
  readonly expiresAt: Date;
  readonly adoptedExpiresAt: Date | null;
  readonly isTrusted: boolean;
  readonly userAgent: string | null;
  readonly deviceType: string | null;
};

const browserSession = (overrides: Partial<SessionRow> = {}): SessionRow => ({
  id: SID,
  expiresAt: new Date(Date.now() + 10 * DAY_MS),
  adoptedExpiresAt: null,
  isTrusted: false,
  userAgent: CHROME,
  deviceType: 'desktop',
  ...overrides,
});

type UpdateManyCall = {
  where: { id: string; userId?: string; isValid?: boolean; expiresAt?: { gt?: Date; lt?: Date }; adoptedExpiresAt?: Date };
  data: { expiresAt?: Date; adoptedExpiresAt?: null; lastActivityAt?: Date };
};

const mount = async (
  named: SessionRow | null,
  options: { updateMany?: jest.Mock<any> } = {}
): Promise<{ app: FastifyInstance; updateMany: jest.Mock<any>; update: jest.Mock<any>; findFirst: jest.Mock<any> }> => {
  const updateMany = options.updateMany ?? jest.fn<any>(async () => ({ count: 1 }));
  const update = jest.fn<any>(async () => ({}));
  const findFirst = jest.fn<any>(async () => named);
  const prisma = {
    user: { findUnique: jest.fn<any>(async () => ({ isActive: true, deletedAt: null, birthDate: null, city: null, cityCircle: null })) },
    accountDeletionRequest: { findFirst: jest.fn<any>(async () => null) },
    userSession: { findFirst, update, updateMany, count: jest.fn<any>(async () => 1) },
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async () => undefined);
  registerMagicLinkRoutes({
    fastify: app,
    authService: {
      jwtSecret: 'secret',
      getUserById: jest.fn<any>(async () => ({
        id: USER_ID, username: 'alice', email: 'alice@example.com', role: 'USER', isActive: true,
        systemLanguage: 'fr', createdAt: new Date('2025-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z'),
      })),
      generateToken: jest.fn<any>(() => 'nouveau'),
      getUserPermissions: jest.fn<any>(() => []),
    },
    prisma,
    redis: null,
    phoneTransferService: {},
    smsService: {},
    cacheStore: {},
  } as never);
  await app.ready();
  return { app, updateMany, update, findFirst };
};

const refresh = async (app: FastifyInstance, payload: Record<string, string> = { token: 'jeton' }) => {
  const before = Date.now();
  const res = await app.inject({ method: 'POST', url: '/refresh', payload });
  const after = Date.now();
  await app.close();
  return { res, before, after };
};

const slides = (updateMany: jest.Mock<any>): UpdateManyCall[] =>
  (updateMany.mock.calls.map(([args]) => args) as UpdateManyCall[]).filter((args) => args.where.adoptedExpiresAt === undefined);

const expectSlidBy = (call: UpdateManyCall, days: number, window: { before: number; after: number }) => {
  const next = call.data.expiresAt?.getTime() ?? Number.NaN;
  expect(next).toBeGreaterThanOrEqual(window.before + days * DAY_MS);
  expect(next).toBeLessThanOrEqual(window.after + days * DAY_MS);
};

describe('POST /auth/refresh — une session utilisée ne se ferme plus (#23996)', () => {
  it('une session de NAVIGATEUR sans confiance est repoussée de trente jours', async () => {
    const { app, updateMany, update } = await mount(browserSession());

    const { res, before, after } = await refresh(app);

    expect(res.statusCode).toBe(200);
    const [slide, ...others] = slides(updateMany);
    expect(others).toEqual([]);
    expectSlidBy(slide, 30, { before, after });
    expect(update).not.toHaveBeenCalled();
  });

  it("une session d'APPLICATION mobile est repoussée de trois cent soixante-cinq jours", async () => {
    const { app, updateMany } = await mount(
      browserSession({ userAgent: IOS_APP, deviceType: 'mobile', expiresAt: new Date(Date.now() + 100 * DAY_MS) })
    );

    const { before, after } = await refresh(app);

    expectSlidBy(slides(updateMany)[0], 365, { before, after });
  });

  it('une session de CONFIANCE est repoussée de trois cent soixante-cinq jours, navigateur compris', async () => {
    const { app, updateMany } = await mount(browserSession({ isTrusted: true, expiresAt: new Date(Date.now() + 200 * DAY_MS) }));

    const { before, after } = await refresh(app);

    expectSlidBy(slides(updateMany)[0], 365, { before, after });
  });

  it("l'écriture est CONDITIONNELLE : la ligne du porteur, valide, vivante, et dont l'échéance gagne plus d'un jour", async () => {
    const { app, updateMany } = await mount(browserSession());

    const { before, after } = await refresh(app);

    const { where, data } = slides(updateMany)[0];
    expect(where.id).toBe(SID);
    expect(where.userId).toBe(USER_ID);
    expect(where.isValid).toBe(true);
    expect(where.expiresAt?.gt?.getTime()).toBeGreaterThanOrEqual(before);
    expect(where.expiresAt?.gt?.getTime()).toBeLessThanOrEqual(after);
    expect(where.expiresAt?.lt?.getTime()).toBe((data.expiresAt?.getTime() ?? Number.NaN) - DAY_MS);
    expect(data.lastActivityAt).toBeInstanceOf(Date);
  });

  it("la lecture de la session nommée projette ce qui décide de sa classe et de son échéance", async () => {
    const { app, findFirst } = await mount(browserSession());

    await refresh(app);

    expect(findFirst.mock.calls[0][0].select).toEqual({
      id: true,
      adoptedExpiresAt: true,
      expiresAt: true,
      isTrusted: true,
      userAgent: true,
      deviceType: true,
    });
  });

  it("une échéance qui gagnerait moins d'un jour n'écrit rien", async () => {
    const { app, updateMany } = await mount(browserSession({ expiresAt: new Date(Date.now() + 30 * DAY_MS - 60 * MINUTE_MS) }));

    const { res } = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("une échéance plus LOINTAINE que celle de la classe n'est jamais raccourcie", async () => {
    const { app, updateMany } = await mount(browserSession({ expiresAt: new Date(Date.now() + 300 * DAY_MS) }));

    await refresh(app);

    expect(updateMany).not.toHaveBeenCalled();
  });

  it('une session refusée (révoquée, invalide ou échue) reste refusée et ne glisse pas', async () => {
    const { app, updateMany, update } = await mount(null);

    const { res } = await refresh(app);

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('SESSION_REVOKED');
    expect(updateMany).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("une session de lien encore en attente est ADOPTÉE à son échéance mise de côté, sans être allongée au-delà", async () => {
    const attendue = new Date(Date.now() + 30 * DAY_MS - 2 * MINUTE_MS);
    const { app, updateMany } = await mount(
      browserSession({ expiresAt: new Date(Date.now() + 8 * MINUTE_MS), adoptedExpiresAt: attendue })
    );

    const { res } = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0][0].data).toEqual({ expiresAt: attendue, adoptedExpiresAt: null });
    expect(slides(updateMany)).toEqual([]);
  });

  it("c'est la session NOMMÉE qui glisse, pas une session de confiance présentée à côté", async () => {
    mockFindTrustedSession.mockResolvedValueOnce({
      id: TRUSTED_ELSEWHERE, expiresAt: new Date(Date.now() + 5 * DAY_MS), isTrusted: true, userAgent: CHROME, deviceType: 'desktop',
    });
    const { app, updateMany, update } = await mount(browserSession());

    await refresh(app, { token: 'jeton', sessionToken: 'jeton-de-session' });

    expect(slides(updateMany).map((call) => call.where.id)).toEqual([SID]);
    expect(update).not.toHaveBeenCalled();
  });

  it("une écriture qui lève ne fait pas tomber le rafraîchissement", async () => {
    const { app } = await mount(browserSession(), { updateMany: jest.fn<any>(async () => { throw new Error('mongo down'); }) });

    const { res } = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(res.json().data.token).toBe('nouveau');
  });

  it('la réponse garde sa forme : aucun champ ajouté ni retiré', async () => {
    const { app } = await mount(browserSession());

    const { res } = await refresh(app, { token: 'jeton', sessionToken: 'jeton-de-session' });

    expect(Object.keys(res.json().data).sort()).toEqual(['expiresIn', 'sessionToken', 'token', 'user']);
    expect(res.json().data.sessionToken).toBe('jeton-de-session');
    expect(res.json().data.expiresIn).toBe(24 * 60 * 60);
  });
});
