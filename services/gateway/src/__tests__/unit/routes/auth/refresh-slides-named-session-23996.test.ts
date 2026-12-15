/**
 * #23996 — une session utilisée ne se ferme plus. Un rafraîchissement RÉUSSI
 * repousse l'échéance de la session que le jeton NOMME, de la durée de sa
 * classe (confiance, application mobile, navigateur). Les lectures et les
 * écritures de session passent par un monde qui ÉVALUE leur `where`
 * (`helpers/mongo-where`) : c'est l'état de la ligne après la requête qui
 * parle. Ce que ces témoins ne prouvent pas : le connecteur réel.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import { matchesMongoWhere, type MongoDocument } from '../../../helpers/mongo-where';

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
  id: string;
  userId: string;
  isValid: boolean;
  expiresAt: Date;
  adoptedExpiresAt: Date | null;
  isTrusted: boolean;
  userAgent: string | null;
  deviceType: string | null;
  lastActivityAt?: Date;
};

const browserSession = (overrides: Partial<SessionRow> = {}): SessionRow => ({
  id: SID,
  userId: USER_ID,
  isValid: true,
  expiresAt: new Date(Date.now() + 10 * DAY_MS),
  adoptedExpiresAt: null,
  isTrusted: false,
  userAgent: CHROME,
  deviceType: 'desktop',
  ...overrides,
});

type UpdateManyCall = {
  where: { id: string; userId?: string; isValid?: boolean; expiresAt?: { gt?: Date; lt?: Date }; adoptedExpiresAt?: Date };
  data: { expiresAt?: Date; adoptedExpiresAt?: null; lastActivityAt?: Date; tokenGeneration?: number };
};

type MountOptions = {
  readonly updateMany?: jest.Mock<any>;
  readonly betweenReadAndWrite?: (row: SessionRow) => void;
  readonly user?: Record<string, unknown>;
  readonly birthDate?: Date | null;
};

const mount = async (
  named: SessionRow | null,
  options: MountOptions = {}
): Promise<{ app: FastifyInstance; updateMany: jest.Mock<any>; update: jest.Mock<any>; findFirst: jest.Mock<any> }> => {
  const rows: SessionRow[] = named ? [named] : [];
  const matching = (where: MongoDocument | undefined) => rows.filter((row) => matchesMongoWhere(row as MongoDocument, where));
  const updateMany = options.updateMany ?? jest.fn<any>(async (args: { where: MongoDocument; data: Partial<SessionRow> }) => {
    const touched = matching(args.where);
    touched.forEach((row) => Object.assign(row, args.data));
    return { count: touched.length };
  });
  const update = jest.fn<any>(async () => ({}));
  const findFirst = jest.fn<any>(async (args: { where: MongoDocument }) => {
    const [row] = matching(args.where);
    if (!row) return null;
    const read = { ...row };
    options.betweenReadAndWrite?.(row);
    return read;
  });
  const prisma = {
    user: { findUnique: jest.fn<any>(async () => ({ isActive: true, deletedAt: null, birthDate: options.birthDate ?? null, city: null, cityCircle: null })) },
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
        ...options.user,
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

const refresh = async (
  app: FastifyInstance,
  payload: Record<string, string> = { token: 'jeton' },
  headers: Record<string, string> = {}
) => {
  const before = Date.now();
  const res = await app.inject({ method: 'POST', url: '/refresh', payload, headers });
  const after = Date.now();
  await app.close();
  return { res, before, after };
};

const isRotation = (args: UpdateManyCall): boolean => args.data.tokenGeneration !== undefined;

const expiryWrites = (updateMany: jest.Mock<any>): UpdateManyCall[] =>
  (updateMany.mock.calls.map(([args]) => args) as UpdateManyCall[]).filter((args) => !isRotation(args));

const slides = (updateMany: jest.Mock<any>): UpdateManyCall[] =>
  expiryWrites(updateMany).filter((args) => args.where.adoptedExpiresAt === undefined);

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
      country: true, platform: true, sessionToken: true,
      tokenGeneration: true,
      tokenGenerationConfirmedAt: true, tokenGenerationRotatedAt: true, tokenGenerationRotatedBy: true,
    });
  });

  it("une échéance qui gagnerait moins d'un jour n'écrit rien", async () => {
    const { app, updateMany } = await mount(browserSession({ expiresAt: new Date(Date.now() + 30 * DAY_MS - 60 * MINUTE_MS) }));

    const { res } = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(expiryWrites(updateMany)).toEqual([]);
  });

  it("une échéance plus LOINTAINE que celle de la classe n'est jamais raccourcie", async () => {
    const { app, updateMany } = await mount(browserSession({ expiresAt: new Date(Date.now() + 300 * DAY_MS) }));

    await refresh(app);

    expect(expiryWrites(updateMany)).toEqual([]);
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
    expect(expiryWrites(updateMany)).toHaveLength(1);
    expect(expiryWrites(updateMany)[0].data).toEqual({ expiresAt: attendue, adoptedExpiresAt: null });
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

  it("la classe se lit sur la LIGNE : une session ouverte sous Chrome, rafraîchie sous un User-Agent d'application, glisse de trente jours", async () => {
    const row = browserSession();
    const { app } = await mount(row);

    const { before, after } = await refresh(app, { token: 'jeton' }, { 'user-agent': IOS_APP, 'x-meeshy-platform': 'ios' });

    expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 30 * DAY_MS);
    expect(row.expiresAt.getTime()).toBeLessThanOrEqual(after + 30 * DAY_MS);
  });

  it.each([
    ['révoquée', (row: SessionRow) => { row.isValid = false; }],
    ['échue', (row: SessionRow) => { row.expiresAt = new Date(Date.now() - MINUTE_MS); }],
    ["passée à un autre compte", (row: SessionRow) => { row.userId = '507f1f77bcf86cd799439099'; }],
    ['déjà glissée par une autre instance', (row: SessionRow) => { row.expiresAt = new Date(Date.now() + 30 * DAY_MS - MINUTE_MS); }],
  ])("une ligne %s entre la lecture et l'écriture n'est pas réécrite", async (_cas, mutation) => {
    const row = browserSession();
    const { app, updateMany } = await mount(row, { betweenReadAndWrite: mutation });

    await refresh(app);
    const expected = { ...row };

    const expiryResults = await Promise.all(
      updateMany.mock.calls.flatMap(([args], index) => (isRotation(args as UpdateManyCall) ? [] : [updateMany.mock.results[index]?.value]))
    );
    expect(expiryResults).toEqual(expiryResults.map(() => ({ count: 0 })));
    expect(row).toEqual(expected);
    expect(row.lastActivityAt).toBeUndefined();
  });

  it("un compte dont le délai de grâce de l'adresse est passé est refusé SANS glissement ni adoption", async () => {
    const row = browserSession();
    const born = row.expiresAt.getTime();
    const { app, updateMany } = await mount(row, { user: { activation: { phase: 'blocked' } } });

    const { res } = await refresh(app);

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('ACCOUNT_ACTIVATION_REQUIRED');
    expect(updateMany).not.toHaveBeenCalled();
    expect(row.expiresAt.getTime()).toBe(born);
  });

  it("un compte sous l'âge minimal est refusé SANS glissement ni adoption", async () => {
    const row = browserSession();
    const born = row.expiresAt.getTime();
    const { app, updateMany } = await mount(row, { birthDate: new Date(Date.now() - 5 * 365 * DAY_MS) });

    const { res } = await refresh(app);

    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.json().code).toBe('AGE_BELOW_MINIMUM');
    expect(updateMany).not.toHaveBeenCalled();
    expect(row.expiresAt.getTime()).toBe(born);
  });

  it('la réponse garde sa forme : aucun champ ajouté ni retiré', async () => {
    const { app } = await mount(browserSession());

    const { res } = await refresh(app, { token: 'jeton', sessionToken: 'jeton-de-session' });

    expect(Object.keys(res.json().data).sort()).toEqual(['expiresIn', 'sessionToken', 'token', 'user']);
    expect(res.json().data.sessionToken).toBe('jeton-de-session');
    expect(res.json().data.expiresIn).toBe(24 * 60 * 60);
  });
});

describe('POST /auth/refresh — un jeton plus vieux que la durée de sa session ne se rafraîchit plus (#23996)', () => {
  const tokenAged = (days: number) =>
    mockVerify.mockReturnValueOnce({ userId: USER_ID, sid: SID, iat: Math.floor((Date.now() - days * DAY_MS) / 1000) });

  it('un jeton de vingt-neuf jours sur une session de navigateur est accepté', async () => {
    tokenAged(29);
    const { app } = await mount(browserSession());

    const { res } = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(res.json().data.token).toBe('nouveau');
  });

  it('un jeton de trente et un jours sur une session de navigateur est refusé comme une session échue, sans rien écrire', async () => {
    tokenAged(31);
    const row = browserSession();
    const born = row.expiresAt.getTime();
    const { app, updateMany } = await mount(row);

    const { res } = await refresh(app);

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('SESSION_REVOKED');
    expect(res.json().data?.token).toBeUndefined();
    expect(updateMany).not.toHaveBeenCalled();
    expect(row.expiresAt.getTime()).toBe(born);
  });

  it("un jeton de deux cents jours sur une session d'application est accepté", async () => {
    tokenAged(200);
    const { app } = await mount(browserSession({ userAgent: IOS_APP, deviceType: 'mobile', expiresAt: new Date(Date.now() + 165 * DAY_MS) }));

    const { res } = await refresh(app);

    expect(res.statusCode).toBe(200);
  });

  it('un jeton de deux cents jours sur une session de navigateur de CONFIANCE est accepté', async () => {
    tokenAged(200);
    const { app } = await mount(browserSession({ isTrusted: true, expiresAt: new Date(Date.now() + 165 * DAY_MS) }));

    const { res } = await refresh(app);

    expect(res.statusCode).toBe(200);
  });

  it.each([
    ['absent', undefined],
    ['non numérique', 'hier'],
    ['non fini', Number.NaN],
  ])("un jeton dont l'`iat` est %s est refusé", async (_cas, iat) => {
    mockVerify.mockReturnValueOnce({ userId: USER_ID, sid: SID, iat });
    const { app, updateMany } = await mount(browserSession());

    const { res } = await refresh(app);

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('SESSION_REVOKED');
    expect(updateMany).not.toHaveBeenCalled();
  });
});
