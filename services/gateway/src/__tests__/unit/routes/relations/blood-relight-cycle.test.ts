/**
 * #14587 — la seule voie de rallumage d'un partage entre deux Sangs : redescente à
 * Proche, nouvelle demande de Sang, puis rituel. La redescente éteint les partages
 * des deux côtés et le cool-down de 30 jours tombe sur l'AUTRE ; celui qui descend
 * peut redemander le Sang, la série tenue avant la redescente devant encore compter.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn(async (args: { op: () => unknown }) => args.op()),
}));
jest.mock('../../../../services/engagement/EngagementService', () => ({
  EngagementService: jest.fn().mockImplementation(() => ({ recordActivity: jest.fn(async () => undefined) })),
}));
const cache = new Map<string, { value: string; expiresAt: number }>();
jest.mock('../../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../../services/CacheStore') as object),
  getCacheStore: () => ({
    get: async (key: string) => {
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
    del: async (key: string) => { cache.delete(key); },
  }),
}));
jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: async () => new Map() }),
}));

import { directoryFriendRequestsRoutes } from '../../../../routes/directory/friend-requests';
import { relationsRoutes } from '../../../../routes/relations';
import { relationsLevelRoutes } from '../../../../routes/relations/level';
import {
  AUTRE, DAY, MOI, NOW, buildRelationApp, freezeClock, lien, semaineActive, thawClock,
  type AppOptions, type TestApp,
} from '../../../helpers/relation-app';

const DIR = '/api/v1/directory';
const REL = '/api/v1/relations';
const LOW = MOI < AUTRE ? MOI : AUTRE;
const HIGH = MOI < AUTRE ? AUTRE : MOI;

const appli = (options: AppOptions): Promise<TestApp> =>
  buildRelationApp(async (a) => {
    await a.register(directoryFriendRequestsRoutes, { prefix: DIR });
    await a.register(relationsRoutes, { prefix: REL });
    await a.register(relationsLevelRoutes, { prefix: REL });
  }, options);

const PARTAGES = { listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true };
const semaines = (n: number) => Array.from({ length: n }, (_, i) => semaineActive(i, LOW, HIGH));

beforeEach(() => { cache.clear(); freezeClock(NOW); });
afterEach(() => thawClock());

describe('#14587 — redescente puis redemande : la seule voie de rallumage', () => {
  it('descendre à Proche éteint les partages des deux côtés, retient l’autre 30 jours, et celui qui descend redemande le Sang', async () => {
    const app = await appli({
      liens: [lien('BLOOD', 'BLOOD', { levelSince: new Date(NOW.getTime() - 200 * DAY) })],
      jours: semaines(13),
      reglages: [
        { ownerId: MOI, otherId: AUTRE, ...PARTAGES },
        { ownerId: AUTRE, otherId: MOI, ...PARTAGES },
      ],
    });

    const baisse = await app.call('POST', `${REL}/${AUTRE}/level`, { level: 'CLOSE' }, MOI);
    expect(baisse.status).toBe(200);
    expect(baisse.body.data).toMatchObject({ userId: AUTRE, effectiveLevel: 'CLOSE', grantedByMe: 'CLOSE' });

    const row = app.store.relations()[0];
    expect(MOI === LOW ? row.grantedByLow : row.grantedByHigh).toBe('CLOSE');
    expect(MOI === LOW ? row.grantedByHigh : row.grantedByLow).toBe('BLOOD');
    expect(MOI === LOW ? row.cooldownLowUntil : row.cooldownHighUntil).toBeUndefined();
    expect(MOI === LOW ? row.cooldownHighUntil : row.cooldownLowUntil).toEqual(new Date(NOW.getTime() + 30 * DAY));
    for (const ligne of app.reglages()) {
      expect(ligne).toMatchObject({ listeningTitleShared: false, locationShared: false, locationHistoryShared: false, proximityShared: false });
    }

    const redemande = await app.call('POST', `${DIR}/friend-requests`, { receiverId: AUTRE, targetLevel: 'BLOOD' }, MOI);
    await app.close();

    expect({ status: redemande.status, code: redemande.body.code }).toEqual({ status: 201, code: undefined });
    expect(app.store.friendRequests()).toHaveLength(1);
    expect(app.store.friendRequests()[0]).toMatchObject({ senderId: MOI, receiverId: AUTRE, status: 'pending', targetLevel: 'BLOOD' });
  });
});
