/**
 * #14685 — retirer un consentement du Sang efface chez l'autre sa dernière
 * position et son dernier titre : `blood:share-ended` { userId }, sans raison,
 * dans la room `user:<autre>`. Les trois consentements du rituel qui portent
 * une position ou un titre (`listeningTitleShared`, `locationShared`,
 * `locationHistoryShared`) le déclenchent ; la proximité, qui n'en porte ni
 * l'un ni l'autre, ne le fait pas. Le geste ne se répète que sur la
 * transition accordé → retiré.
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
  }),
}));

jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn(async (args: { op: () => Promise<unknown> }) => args.op()),
}));

jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({
    sendToUser: async () => [],
  }),
}));

import { bringRoutes } from '../../../../routes/bring';
import { relationsRoutes } from '../../../../routes/relations';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, buildBringApp, lien, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const TERMINE = 'blood:share-ended';
const TOUT_PARTAGE = { listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true };
const AU_RITUEL = new Date('2026-10-01T00:00:00.000Z');

const sang = (): BringAppOptions => ({
  liens: [lien('BLOOD', 'BLOOD')],
  reglages: [
    { ownerId: MOI, otherId: AUTRE, bringBlockedAt: null, consentedAt: AU_RITUEL, ...TOUT_PARTAGE },
    { ownerId: AUTRE, otherId: MOI, bringBlockedAt: null, consentedAt: AU_RITUEL, ...TOUT_PARTAGE },
  ],
});

const appli = (options: BringAppOptions = sang()): Promise<BringTestApp> =>
  buildBringApp(async (a) => {
    await a.register(bringRoutes, { prefix: '/api/v1/bring' });
    await a.register(relationsRoutes, { prefix: '/api/v1/relations' });
  }, options);

const regler = (app: BringTestApp, body: unknown) => app.call('PUT', `/api/v1/relations/${AUTRE}/settings`, body, MOI);
const terminés = (app: BringTestApp) => app.emissions.filter((e) => e.event === TERMINE);

const drapeau = { ...process.env };
beforeEach(() => {
  cache.clear();
  freezeClock(NOW);
  process.env.BLOOD_LOCATION_ENABLED = 'true';
  process.env.BLOOD_LOCATION_ALLOWLIST = '*';
});
afterEach(() => {
  thawClock();
  process.env = { ...drapeau };
});

describe('#14685 — un retrait de consentement efface la dernière position et le dernier titre de l’autre', () => {
  it.each(['listeningTitleShared', 'locationShared', 'locationHistoryShared'])(
    'retirer `%s` émet `blood:share-ended` { userId } seul, dans la room de l’autre',
    async (consentement) => {
      const app = await appli();
      const res = await regler(app, { [consentement]: false });
      await app.close();

      expect(res.status).toBe(200);
      expect(terminés(app)).toEqual([{ room: `user:${AUTRE}`, event: TERMINE, payload: { userId: MOI } }]);
      expect(Object.keys(terminés(app)[0]?.payload ?? {})).toEqual(['userId']);
    },
  );

  it('un retrait rejoué ne réémet pas : seul le passage accordé → retiré parle', async () => {
    const app = await appli();
    await regler(app, { locationShared: false });
    await regler(app, { locationShared: false });
    await app.close();

    expect(terminés(app)).toHaveLength(1);
  });

  it('la proximité ne porte ni position ni titre : retirée avec la position, elle n’ajoute rien', async () => {
    const app = await appli();
    await regler(app, { proximityShared: false, locationShared: false });
    await app.close();

    expect(terminés(app)).toEqual([{ room: `user:${AUTRE}`, event: TERMINE, payload: { userId: MOI } }]);
  });
});
