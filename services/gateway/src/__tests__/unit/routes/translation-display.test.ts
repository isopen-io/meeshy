/**
 * Les paires traduites par défaut (#26312) : le serveur en passe une ou la retire
 * sans nouvelle version des apps ; seule l'administration écrit, et une liste à
 * moitié lisible ne s'applique jamais.
 *
 * @jest-environment node
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { translationDisplayAdminRoutes, translationDisplayRoutes } from '../../../routes/translation-display';

const ADMIN_ID = '507f1f77bcf86cd799439001';
const RULE = { source: 'es', target: 'fr', kind: 'message', engine: 'meeshy' };

const makePrisma = () => {
  const rows = new Map<string, { rules: unknown; updatedAt: Date }>();
  const audit = jest.fn(async (_args: unknown) => ({}));
  const prisma = {
    translationDisplayConfig: {
      findUnique: jest.fn(async () => rows.get('default') ?? null),
      upsert: jest.fn(async ({ update }: { update: { rules: unknown } }) => {
        const row = { rules: update.rules, updatedAt: new Date('2026-12-24T10:00:00.000Z') };
        rows.set('default', row);
        return row;
      }),
    },
    adminAuditLog: { create: audit },
  } as unknown as PrismaClient;
  return { prisma, rows, audit };
};

const apps: FastifyInstance[] = [];
const buildApp = async (prisma: PrismaClient, role: string) => {
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  app.decorate('authenticate', async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    Object.assign(request, {
      authContext: {
        type: 'registered', isAuthenticated: true, isAnonymous: false,
        userId: ADMIN_ID, registeredUser: { id: ADMIN_ID, role }, hasFullAccess: true,
      },
    });
  });
  await app.register(translationDisplayRoutes);
  await app.register(translationDisplayAdminRoutes, { prefix: '/admin' });
  apps.push(app);
  return app;
};

const put = (app: FastifyInstance, defaultRules: unknown) =>
  app.inject({ method: 'PUT', url: '/admin/translation-display', payload: { defaultRules } as object });
const read = async (app: FastifyInstance) => (await app.inject({ method: 'GET', url: '/translation-display' })).json().data;

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('GET /translation-display', () => {
  it('ne traduit rien par défaut tant que personne ne l’a décidé', async () => {
    const app = await buildApp(makePrisma().prisma, 'USER');
    expect(await read(app)).toEqual({ defaultRules: [], updatedAt: null });
  });

  it('sert une paire dès qu’elle est passée, et la retire dès qu’elle est retirée', async () => {
    const app = await buildApp(makePrisma().prisma, 'BIGBOSS');
    expect(await read(app)).toMatchObject({ defaultRules: [] });
    expect((await put(app, [RULE])).statusCode).toBe(200);
    expect((await read(app)).defaultRules).toEqual([RULE]);
    expect((await put(app, [])).statusCode).toBe(200);
    expect((await read(app)).defaultRules).toEqual([]);
  });

  it('se relit en 304 tant que rien ne change, et en entier dès qu’une paire passe ou se retire (#26646)', async () => {
    const app = await buildApp(makePrisma().prisma, 'BIGBOSS');
    const reread = (etag?: string) => app.inject({ method: 'GET', url: '/translation-display', headers: etag ? { 'if-none-match': etag } : {} });
    const first = await reread();
    const etag = String(first.headers.etag);
    expect(first.headers['cache-control']).toBe('private, no-cache');
    const unchanged = await reread(etag);
    expect([unchanged.statusCode, unchanged.body, unchanged.headers.etag]).toEqual([304, '', etag]);

    await put(app, [RULE]);
    const changed = await reread(etag);
    expect(changed.statusCode).toBe(200);
    expect(changed.json().data.defaultRules).toEqual([RULE]);
    await put(app, []);
    expect((await reread(String(changed.headers.etag))).statusCode).toBe(200);
  });

  it('une ligne abîmée en base vaut « aucune paire »', async () => {
    const world = makePrisma();
    world.rows.set('default', { rules: [RULE, { source: 'es' }], updatedAt: new Date() });
    expect((await read(await buildApp(world.prisma, 'USER'))).defaultRules).toEqual([]);
  });
});

describe('PUT /admin/translation-display', () => {
  it.each(['USER', 'ANALYST', 'AUDIT', 'MODERATOR'])('refuse %s', async (role) => {
    const world = makePrisma();
    expect((await put(await buildApp(world.prisma, role), [RULE])).statusCode).toBe(403);
    expect(world.rows.size).toBe(0);
  });

  it.each([
    ['une langue inconnue', [{ ...RULE, source: 'xx' }]],
    ['une langue vers elle-même', [{ ...RULE, target: 'es' }]],
    ['un contenu inconnu', [{ ...RULE, kind: 'tout' }]],
    ['une bonne règle suivie d’une mauvaise', [RULE, { source: 'es' }]],
  ])('refuse la liste entière pour %s', async (_name, rules) => {
    const world = makePrisma();
    const response = await put(await buildApp(world.prisma, 'ADMIN'), rules);
    expect(response.statusCode).toBe(400);
    expect(world.rows.size).toBe(0);
  });

  it('normalise, retire les doublons et laisse sa trace', async () => {
    const world = makePrisma();
    const app = await buildApp(world.prisma, 'ADMIN');
    const response = await put(app, [{ ...RULE, source: 'es-MX' }, RULE]);
    expect(response.json().data.defaultRules).toEqual([RULE]);
    expect(world.audit).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'UPDATE_TRANSLATION_DISPLAY', entity: 'TranslationDisplayConfig' }),
    });
  });
});
