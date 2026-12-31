/**
 * Les routes des demandes durables (#26312) : un compte demande et retrouve, un
 * invité est refusé, un refus dit sa raison sans rien dire du contenu, et la
 * personne qui a demandé est la seule prévenue.
 *
 * @jest-environment node
 */
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { RequestedContentResult } from '../../../services/translation-requests/requestedContent';
import { translationRequestRoutes } from '../../../routes/translation-requests';
import { RateLimiter } from '../../../utils/rate-limiter';
import { computeETagFromSerialized, conditionalGetOnSend } from '../../../utils/etag';

const mockLoad = jest.fn<(prisma?: unknown, what?: { readonly target: { readonly id: string } }) => Promise<RequestedContentResult>>();
const mockBroadcast = jest.fn();
const mockCredit = jest.fn();
jest.mock('../../../services/translation-requests/requestedContent', () => ({
  loadRequestedContent: (prisma: unknown, what: { readonly target: { readonly id: string } }) => mockLoad(prisma, what),
}));
jest.mock('../../../services/translation-requests/launchTranslation', () => ({ translationLauncher: () => async () => true }));
jest.mock('../../../utils/socket-broadcast', () => ({ broadcastToUser: (...args: unknown[]) => mockBroadcast(...args) }));
jest.mock('../../../services/messaging/translationRequestCredit', () => ({
  lazyTranslationRequestEngagement: () => null,
  creditTranslationRequest: (...args: unknown[]) => mockCredit(...args),
}));

const USER = '507f1f77bcf86cd799439001';
const SOMEONE_ELSE = '507f1f77bcf86cd799439002';
const PAYLOAD = { target: { kind: 'message', id: '507f1f77bcf86cd799439011' }, targetLanguage: 'en' };

const makePrisma = () => {
  const rows: Record<string, unknown>[] = [];
  return {
    translationPairDay: { upsert: async () => ({}) },
    translationRequest: {
      create: async ({ data }: { data: object }) => {
        const row = { id: `r${rows.length}`, engine: 'meeshy', ...data };
        rows.push(row);
        return { ...row };
      },
      findUnique: async ({ where }: { where: { id?: string } }) => ({ ...(rows.find((row) => row.id === where.id) ?? rows[0]) }),
      findFirst: async () => null,
      findMany: async ({ where }: { where: { requesterId?: string } }) => rows.filter((row) => row.requesterId === where.requesterId).map((row) => ({ ...row })),
      updateMany: async ({ where, data }: { where: { id?: string }; data: object }) => {
        Object.assign(rows.find((row) => row.id === where.id) ?? rows[0] ?? {}, data);
        return { count: 1 };
      },
      deleteMany: async () => ({ count: rows.splice(0).length }),
    },
  };
};

const apps: FastifyInstance[] = [];
const buildApp = async ({ isGuest = false, reader = USER, prisma = makePrisma() } = {}) => {
  const app = Fastify({ logger: false });
  /* Le crochet de `server.ts`, posé avant les routes comme là-bas : c'est lui qui valide leurs lectures. */
  app.addHook('onSend', conditionalGetOnSend);
  app.decorate('prisma', prisma as never);
  app.decorate('translationService', Object.assign(new EventEmitter(), { getZmqClient: () => null }) as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    Object.assign(request, {
      authContext: isGuest
        ? { type: 'anonymous', isAuthenticated: true, isAnonymous: true, userId: 'p1' }
        : { type: 'user', isAuthenticated: true, isAnonymous: false, userId: reader, registeredUser: { id: reader, role: 'USER' }, hasFullAccess: true },
    });
  });
  await app.register(translationRequestRoutes);
  await app.ready();
  apps.push(app);
  return app;
};
const ask = (app: FastifyInstance, payload: object = PAYLOAD) => app.inject({ method: 'POST', url: '/translation-requests', payload });
const mine = (app: FastifyInstance, etag?: string) => app.inject({ method: 'GET', url: '/translation-requests', headers: etag ? { 'if-none-match': etag } : {} });

beforeEach(() => {
  [mockLoad, mockBroadcast, mockCredit].forEach((mock) => mock.mockReset());
  mockLoad.mockResolvedValue({
    found: true,
    content: { sourceLanguage: 'fr', contentVersion: 'original', stages: [{ kind: 'text', state: 'pending' }] },
  });
});
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('demandes de traduction', () => {
  it('une demande se retrouve, et la personne qui l’a faite est prévenue sans texte', async () => {
    const app = await buildApp();
    const asked = await ask(app);
    expect(asked.statusCode).toBe(200);
    expect(asked.json().data).toMatchObject({ target: PAYLOAD.target, targetLanguage: 'en', state: 'running', stages: [{ kind: 'text', state: 'running' }] });
    expect((await mine(app)).json().data).toEqual([asked.json().data]);
    expect(mockBroadcast).toHaveBeenCalledWith(expect.anything(), USER, 'translation:request-updated', asked.json().data);
    expect(mockCredit).toHaveBeenCalledTimes(1);
  });

  it('ses demandes se relisent en 304 tant que rien ne change, et en entier dès que l’une aboutit (#26647)', async () => {
    const app = await buildApp();
    await ask(app);
    const first = await mine(app);
    const etag = String(first.headers.etag);
    expect([first.statusCode, first.json().data.length]).toEqual([200, 1]);
    expect(first.headers['cache-control']).toBe('private, no-cache');
    const unchanged = await mine(app, etag);
    expect([unchanged.statusCode, unchanged.body, unchanged.headers.etag]).toEqual([304, '', etag]);
    expect(unchanged.headers['cache-control']).toBe('private, no-cache');
    const unconditional = await mine(app);
    expect([unconditional.statusCode, unconditional.body]).toEqual([200, first.body]);

    mockLoad.mockResolvedValue({
      found: true,
      content: { sourceLanguage: 'fr', contentVersion: 'original', stages: [{ kind: 'text', state: 'ready' }] },
    });
    const ended = await mine(app, etag);
    expect(ended.statusCode).toBe(200);
    expect(ended.headers.etag).not.toBe(etag);
    expect(ended.json().data).toMatchObject([{ state: 'ready', stages: [{ kind: 'text', state: 'ready' }] }]);
    expect((await mine(app, String(ended.headers.etag))).statusCode).toBe(304);
  });

  it('le validateur est celui des octets servis : une réponse qui change de forme n’est jamais confirmée en 304 (#26647)', async () => {
    const app = await buildApp();
    await ask(app);
    const served = await mine(app);
    expect(served.headers.etag).toBe(computeETagFromSerialized(served.body));
  });

  it('un validateur affaibli en route par un intermédiaire vaut toujours son 304 (#26647)', async () => {
    const app = await buildApp();
    await ask(app);
    const etag = String((await mine(app)).headers.etag);
    const unchanged = await mine(app, `W/${etag}`);
    expect([unchanged.statusCode, unchanged.body]).toEqual([304, '']);
  });

  it('un contenu retiré depuis quitte la liste au lieu d’être confirmé en 304 (#26647)', async () => {
    const app = await buildApp();
    await ask(app);
    const etag = String((await mine(app)).headers.etag);
    mockLoad.mockResolvedValue({ found: false, refusal: 'gone' });
    const withdrawn = await mine(app, etag);
    expect([withdrawn.statusCode, withdrawn.json().data]).toEqual([200, []]);
    expect(withdrawn.headers.etag).not.toBe(etag);
  });

  it('le validateur d’un compte ne confirme rien à un autre : il reçoit sa propre liste (#26647)', async () => {
    const prisma = makePrisma();
    const app = await buildApp({ prisma });
    await ask(app);
    const etag = String((await mine(app)).headers.etag);
    const other = await mine(await buildApp({ prisma, reader: SOMEONE_ELSE }), etag);
    expect([other.statusCode, other.json().data]).toEqual([200, []]);
    expect(other.headers.etag).toMatch(/^"[0-9a-f]{64}"$/);
  });

  it('un invité n’a pas de mémoire ici', async () => {
    const app = await buildApp({ isGuest: true });
    expect((await ask(app)).statusCode).toBe(403);
    expect((await mine(app)).statusCode).toBe(403);
    expect((await mine(app, '*')).statusCode).toBe(403);
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it.each([
    ['gone', 404, 'TRANSLATION_GONE'],
    ['protected', 403, 'TRANSLATION_PROTECTED'],
    ['encrypted', 403, 'TRANSLATION_ENCRYPTED'],
    ['unsupported-pair', 422, 'TRANSLATION_UNSUPPORTED_PAIR'],
  ] as const)('un refus « %s » répond %i avec son code, et ne rapporte rien', async (refusal, status, code) => {
    mockLoad.mockResolvedValue({ found: false, refusal });
    const response = await ask(await buildApp());
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ success: false, code });
    expect(mockCredit).not.toHaveBeenCalled();
  });

  it.each([
    ['une sorte inconnue', { ...PAYLOAD, target: { kind: 'biographie', id: 'x' } }],
    ['un champ en trop', { ...PAYLOAD, target: { ...PAYLOAD.target, text: 'Bonjour' } }],
    ['aucune langue', { target: PAYLOAD.target }],
  ])('refuse %s', async (_name, payload) => {
    expect((await ask(await buildApp(), payload)).statusCode).toBe(400);
  });
});

describe('plusieurs contenus en un appel (C19)', () => {
  const targetOf = (n: number) => ({ kind: 'message', id: `507f1f77bcf86cd7994390${String(n).padStart(2, '0')}` });
  const targets = (count: number) => Array.from({ length: count }, (_, n) => targetOf(n));
  const askAll = (app: FastifyInstance, wanted: readonly object[]) => ask(app, { targets: wanted, targetLanguage: 'en' });

  it('cinq contenus font un seul POST : cinq demandes, dans l’ordre, chacune créditée', async () => {
    const response = await askAll(await buildApp(), targets(5));

    expect(response.statusCode).toBe(200);
    expect(response.json().data.map((entry: { target: object; request: { target: object } }) => [entry.target, entry.request.target]))
      .toEqual(targets(5).map((target) => [target, target]));
    expect(mockCredit).toHaveBeenCalledTimes(5);
  });

  it('un refus parmi cinq ne prive pas les quatre autres', async () => {
    const accept = mockLoad.getMockImplementation()!;
    mockLoad.mockImplementation(async (prisma, what) =>
      what?.target.id === targetOf(2).id ? { found: false, refusal: 'encrypted' } : accept(prisma, what));
    const { data } = (await askAll(await buildApp(), targets(5))).json();

    expect(data[2]).toEqual({ target: targetOf(2), refusal: { status: 403, code: 'TRANSLATION_ENCRYPTED' } });
    expect(data.filter((entry: { request?: object }) => entry.request)).toHaveLength(4);
    expect(mockCredit).toHaveBeenCalledTimes(4);
  });

  it('une panne sur un contenu est son refus à lui', async () => {
    mockLoad.mockRejectedValueOnce(new Error('down'));
    const response = await askAll(await buildApp(), targets(2));

    expect(response.statusCode).toBe(200);
    expect(response.json().data[0].refusal).toEqual({ status: 500, code: 'INTERNAL_ERROR' });
    expect(response.json().data[1].request).toBeDefined();
  });

  it('le débit compte les contenus : les premiers passent, les suivants sont refusés, puis tout l’appel', async () => {
    const app = await buildApp();
    await askAll(app, targets(18));
    const over = await askAll(app, targets(5));

    expect(over.statusCode).toBe(200);
    expect(over.json().data.map((entry: { refusal?: { status: number } }) => entry.refusal?.status ?? null)).toEqual([null, null, 429, 429, 429]);
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);

    const closed = await ask(app);
    expect(closed.statusCode).toBe(429);
    expect(closed.json()).toMatchObject({ success: false, code: 'RATE_LIMITED' });
  });

  it('un compteur en panne n’admet rien', async () => {
    const down = jest.spyOn(RateLimiter.prototype, 'consume').mockResolvedValue(null);
    const response = await ask(await buildApp());
    down.mockRestore();

    expect(response.statusCode).toBe(429);
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it.each([
    ['un lot vide', { targets: [], targetLanguage: 'en' }],
    ['plus de vingt contenus', { targets: targets(21), targetLanguage: 'en' }],
    ['un contenu seul et un lot à la fois', { ...PAYLOAD, targets: targets(1) }],
    ['un lot dont un contenu est inconnu', { targets: [targetOf(1), { kind: 'biographie', id: 'x' }], targetLanguage: 'en' }],
  ])('refuse %s', async (_name, payload) => {
    expect((await ask(await buildApp(), payload)).statusCode).toBe(400);
    expect(mockLoad).not.toHaveBeenCalled();
  });
});
