/** @jest-environment node */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

const journal: unknown[] = [];
jest.mock('../../../utils/logger-enhanced', () => {
  const write = (...args: unknown[]) => void journal.push(args);
  const logger = { info: write, warn: write, error: write, debug: write };
  return { enhancedLogger: { ...logger, child: () => logger }, logger };
});

import { linkPreviewRoutes } from '../../../routes/link-preview';
import { registerRequestTimingHooks } from '../../../plugins/request-timing.plugin';
import { createLinkPreviewService, type LinkPreview } from '../../../services/linkPreview/LinkPreviewService';
import { redactReaderFileUrl } from '../../../utils/redact-reader-file-url';

const TARGET = 'https://site.example.com/article?jeton=tres-secret';
const PREVIEW: LinkPreview = { title: 'T', description: null, siteName: 'S', image: { data: 'AAAA', width: 2, height: 1 } };
const REGISTERED = { type: 'user', isAnonymous: false, isAuthenticated: true, userId: 'compte-1' };
const GUEST = { type: 'anonymous', isAnonymous: true, isAuthenticated: true, userId: 'participant-1' };

const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  journal.length = 0;
});

type Setup = { readonly auth?: unknown; readonly message?: unknown; readonly failingPreference?: boolean; readonly served?: LinkPreview | null };

const build = async ({ auth = REGISTERED, message, failingPreference, served = PREVIEW }: Setup = {}) => {
  const asked: { readonly accountId: string; readonly url: string }[] = [];
  const app = Fastify();
  apps.push(app);
  await app.register(rateLimit, { global: false });
  app.decorate('authenticate', async (request: FastifyRequest, reply: { status: (n: number) => { send: (body: unknown) => void } }) => {
    if (auth === null) return reply.status(401).send({ success: false, error: 'Unauthorized' });
    Object.assign(request, { authContext: auth });
  });
  app.decorate('prisma', {
    userPreferences: {
      findUnique: async () => {
        if (failingPreference) throw new Error('base muette');
        return message === undefined ? null : { message };
      },
    },
  } as never);
  registerRequestTimingHooks(app, { logger: { info: (...args) => void journal.push(args), warn: (...args) => void journal.push(args) }, now: (() => { let t = 0; return () => (t += 9000); })() });
  await app.register(linkPreviewRoutes, {
    service: { preview: async (accountId, url) => { asked.push({ accountId, url: url.href }); return served; } },
  });
  await app.ready();
  const get = (query: string) => app.inject({ method: 'GET', url: `/link-preview${query}` });
  return { app, asked, get, preview: (target = TARGET) => get(`?url=${encodeURIComponent(target)}`) };
};

describe('GET /link-preview', () => {
  it('sert l’aperçu entier, hors de tout cache partagé', async () => {
    const { preview, asked } = await build();
    const response = await preview();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, data: PREVIEW });
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(asked).toEqual([{ accountId: 'compte-1', url: TARGET }]);
  });

  it('sérialise `null` pour un site muet', async () => {
    const { preview } = await build({ served: null });
    expect((await preview()).body).toBe('{"success":true,"data":null}');
  });

  it('refuse un invité (403) et une session absente (401), sans rien demander', async () => {
    const guest = await build({ auth: GUEST });
    expect((await guest.preview()).statusCode).toBe(403);
    expect(guest.asked).toHaveLength(0);
    expect((await (await build({ auth: null })).preview()).statusCode).toBe(401);
  });

  it.each(['', '?url=', '?url=pas-une-adresse', '?url=ftp%3A%2F%2Fexample.com', '?url=javascript%3Aalert(1)', `?url=https%3A%2F%2Fexample.com%2F${'a'.repeat(2048)}`, '?url=https%3A%2F%2Fa.example.com&url=https%3A%2F%2Fb.example.com'])(
    'refuse « %s » par un 400',
    async (query) => {
      const { get, asked } = await build();
      expect((await get(query)).statusCode).toBe(400);
      expect(asked).toHaveLength(0);
    },
  );

  it.each([
    ['coupée', { message: { linkPreviewEnabled: false } }],
    ['illisible', { message: { linkPreviewEnabled: 'non' } }],
    ['injoignable', { failingPreference: true }],
  ])('préférence %s : `null`, aucun appel sortant', async (_name, setup) => {
    const { preview, asked } = await build(setup);
    const response = await preview();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, data: null });
    expect(asked).toHaveLength(0);
  });

  it('une préférence d’un autre réglage ne coupe rien', async () => {
    expect((await (await build({ message: { autre: true } })).preview()).json().data).toEqual(PREVIEW);
  });

  it('un refus de sécurité est indiscernable d’un site muet', async () => {
    const service = createLinkPreviewService({ cache: { read: async () => undefined, write: async () => undefined } });
    expect(await service.preview('compte-1', new URL('http://169.254.169.254/'))).toBeNull();
  });

  it('compte 30 demandes par minute et par compte, puis 429', async () => {
    const { preview } = await build();
    const statuses: number[] = [];
    for (let index = 0; index < 31; index += 1) statuses.push((await preview()).statusCode);
    expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it('le journal d’une requête lente ne porte ni l’adresse ni son hôte', async () => {
    const { preview } = await build();
    await preview();
    expect(JSON.stringify(journal)).toContain('link-preview');
    expect(JSON.stringify(journal)).not.toMatch(/example|secret|jeton|article/);
  });
});

describe('redactReaderFileUrl sur l’aperçu de lien', () => {
  it('tait toute la chaîne de requête, quel que soit le paramètre', () => {
    expect(redactReaderFileUrl(`/api/v1/link-preview?url=${encodeURIComponent(TARGET)}`)).toBe('/api/v1/link-preview?[redacted]');
    expect(redactReaderFileUrl('/api/v1/link-preview/?x=1&url=https://a.example/?q=b\n#c')).toBe('/api/v1/link-preview/?[redacted]');
    expect(redactReaderFileUrl('/api/v1/posts?limit=2')).toBe('/api/v1/posts?limit=2');
  });
});
