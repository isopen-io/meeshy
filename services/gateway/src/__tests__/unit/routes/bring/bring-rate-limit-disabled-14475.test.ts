/**
 * #14475 — la limitation de débit COUPÉE hors production (`RATE_LIMIT_DISABLED=true`)
 * n'est pas un magasin injoignable. `RateLimiter.consume` rend `null` dans les deux
 * cas ; le Bring et le talkie lisaient ce `null` comme une panne et fermaient
 * (`503`, `TALKIE_UNAVAILABLE`) : en développement, le bouton disparaissait.
 * Coupée, la limitation compte comme illimitée ; en production, la coupure est
 * ignorée et le quota parle ; une vraie panne ferme toujours.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));

const cache = new Map<string, { value: string; expiresAt: number }>();
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({
    get: async (key: string) => {
      const hit = cache.get(key);
      return hit && hit.expiresAt > Date.now() ? hit.value : null;
    },
    getStrict: async (key: string) => {
      const hit = cache.get(key);
      return hit && hit.expiresAt > Date.now() ? hit.value : null;
    },
    set: async (key: string, value: string, ttl = 3600) => { cache.set(key, { value, expiresAt: Date.now() + ttl * 1000 }); },
    setStrict: async (key: string, value: string, ttl = 3600) => { cache.set(key, { value, expiresAt: Date.now() + ttl * 1000 }); },
    setnx: async (key: string, value: string, ttl = 3600) => {
      const hit = cache.get(key);
      if (hit && hit.expiresAt > Date.now()) return false;
      cache.set(key, { value, expiresAt: Date.now() + ttl * 1000 });
      return true;
    },
    setnxStrict: async (key: string, value: string, ttl = 3600) => {
      const hit = cache.get(key);
      if (hit && hit.expiresAt > Date.now()) return false;
      cache.set(key, { value, expiresAt: Date.now() + ttl * 1000 });
      return true;
    },
    swapStrict: async (key: string, value: string, ttl = 3600) => {
      const hit = cache.get(key);
      cache.set(key, { value, expiresAt: Date.now() + ttl * 1000 });
      return hit && hit.expiresAt > Date.now() ? hit.value : null;
    },
    advanceStrict: async (key: string, from: string, to: string, ttl = 3600) => {
      const hit = cache.get(key);
      if (!hit || hit.expiresAt <= Date.now() || hit.value !== from) return false;
      cache.set(key, { value: to, expiresAt: Date.now() + ttl * 1000 });
      return true;
    },
    del: async (key: string) => { cache.delete(key); },
    delStrict: async (key: string) => { cache.delete(key); },
  }),
}));

jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn(async (args: { op: () => Promise<unknown> }) => args.op()),
}));

const pushes: Array<Record<string, any>> = [];
jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({
    sendToUser: async (options: Record<string, unknown>) => { pushes.push(options); return []; },
  }),
}));


import { bringRoutes } from '../../../../routes/bring';
import { talkieStartRate } from '../../../../socketio/handlers/TalkieHandler';
import type { RateLimiter } from '../../../../utils/rate-limiter';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, buildBringApp, lien, type BringTestApp } from '../../../helpers/bring-app';

const ami = (): Promise<BringTestApp> =>
  buildBringApp(async (a) => { await a.register(bringRoutes, { prefix: '/api/v1/bring' }); }, { liens: [lien('FRIEND', 'FRIEND')] });
const sonner = (app: BringTestApp) => app.call('POST', `/api/v1/bring/${AUTRE}`, undefined, MOI);
const dispo = (app: BringTestApp) => app.call('GET', `/api/v1/bring/${AUTRE}`, undefined, MOI);
const arreter = (app: BringTestApp, bringId: string) => app.call('DELETE', `/api/v1/bring/${bringId}`, undefined, AUTRE);

const env = { RATE_LIMIT_DISABLED: process.env.RATE_LIMIT_DISABLED, NODE_ENV: process.env.NODE_ENV };
const restore = (key: keyof typeof env) => (env[key] === undefined ? delete process.env[key] : (process.env[key] = env[key]));

beforeEach(() => { cache.clear(); pushes.length = 0; freezeClock(NOW); process.env.BRING_ENABLED = 'true'; });
afterEach(() => {
  thawClock();
  delete process.env.BRING_ENABLED;
  restore('RATE_LIMIT_DISABLED');
  restore('NODE_ENV');
});

describe('#14475 — le Bring quand la limitation est coupée en développement', () => {
  it('le Bring est disponible et sonne, au lieu d\'un 503', async () => {
    process.env.RATE_LIMIT_DISABLED = 'true';
    process.env.NODE_ENV = 'development';
    const app = await ami();
    const disponible = await dispo(app);
    const res = await sonner(app);
    await app.close();

    expect(disponible.body.data).toMatchObject({ available: true, perDay: 1, remainingToday: 1 });
    expect(res.status).toBe(201);
  });

  it('coupée, la limitation ne compte rien : un Ami resonne après l\'arrêt, au-delà de son quota d\'un par jour', async () => {
    process.env.RATE_LIMIT_DISABLED = 'true';
    process.env.NODE_ENV = 'development';
    const app = await ami();
    const premier = await sonner(app);
    await arreter(app, premier.body.data.bringId);
    const second = await sonner(app);
    await app.close();

    expect(second.status).toBe(201);
  });

  it('en production, la coupure est ignorée : le quota d\'un Ami parle toujours', async () => {
    process.env.RATE_LIMIT_DISABLED = 'true';
    process.env.NODE_ENV = 'production';
    const app = await ami();
    const premier = await sonner(app);
    await arreter(app, premier.body.data.bringId);
    const second = await sonner(app);
    await app.close();

    expect(premier.status).toBe(201);
    expect(second.body.code).toBe('BRING_QUOTA_EXCEEDED');
  });
});

describe('#14475 — le débit d\'ouverture du talkie', () => {
  const limiter = (consume: RateLimiter['consume']): (() => RateLimiter) => () => ({ consume }) as unknown as RateLimiter;
  const injoignable = limiter(async () => null);

  it('coupée hors production, la limitation laisse ouvrir', async () => {
    process.env.RATE_LIMIT_DISABLED = 'true';
    process.env.NODE_ENV = 'development';
    expect(await talkieStartRate(injoignable)(MOI)).toBe(true);
  });

  it('une vraie panne du magasin ferme toujours (fail-closed)', async () => {
    delete process.env.RATE_LIMIT_DISABLED;
    expect(await talkieStartRate(injoignable)(MOI)).toBeNull();
  });

  it('en production, la coupure est ignorée : la panne ferme', async () => {
    process.env.RATE_LIMIT_DISABLED = 'true';
    process.env.NODE_ENV = 'production';
    expect(await talkieStartRate(injoignable)(MOI)).toBeNull();
  });

  it('le verdict du limiteur passe tel quel : un dépassement refuse', async () => {
    delete process.env.RATE_LIMIT_DISABLED;
    const depasse = limiter(async () => ({ limit: 1, remaining: 0, reset: 0, retryAfter: 30 }));
    const libre = limiter(async () => ({ limit: 1, remaining: 1, reset: 0 }));
    expect(await talkieStartRate(depasse)(MOI)).toBe(false);
    expect(await talkieStartRate(libre)(MOI)).toBe(true);
  });
});
