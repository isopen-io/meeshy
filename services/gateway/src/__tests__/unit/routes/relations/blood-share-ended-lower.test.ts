/**
 * #14685 — sortir du Sang efface, dans les DEUX sens, la dernière position et
 * le dernier titre que chacun gardait de l'autre : `blood:share-ended`
 * { userId }, sans raison, dans la room de chaque compte. La baisse reste
 * silencieuse pour l'autre : aucune notification, et l'événement ne dit pas
 * qu'une baisse a eu lieu — comme un retrait de consentement ou une
 * expiration, il est indiscernable sur le fil.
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
jest.mock('../../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../../services/CacheStore') as object),
  getCacheStore: () => ({ del: async () => undefined }),
}));

import { relationsRoutes } from '../../../../routes/relations';
import { relationsLevelRoutes } from '../../../../routes/relations/level';
import {
  AUTRE, MOI, NOW, buildRelationApp, freezeClock, lien, thawClock, type AppOptions,
} from '../../../helpers/relation-app';

const TERMINE = 'blood:share-ended';
const PREFIXE = '/api/v1/relations';

const appli = (options: AppOptions = {}) =>
  buildRelationApp(async (a) => {
    await a.register(relationsRoutes, { prefix: PREFIXE });
    await a.register(relationsLevelRoutes, { prefix: PREFIXE });
  }, options);

const terminés = (app: Awaited<ReturnType<typeof appli>>) => app.emissions.filter((e) => e.event === TERMINE);

const drapeau = { ...process.env };
beforeEach(() => {
  freezeClock(NOW);
  process.env.BLOOD_LOCATION_ENABLED = 'true';
  process.env.BLOOD_LOCATION_ALLOWLIST = '*';
});
afterEach(() => {
  thawClock();
  process.env = { ...drapeau };
});

describe('#14685 — passer sous le Sang efface les deux caches, sans dire pourquoi', () => {
  it('Sang → Proche : chaque compte reçoit la fin de l’autre, charge `userId` seule', async () => {
    const app = await appli({ liens: [lien('BLOOD', 'BLOOD')] });
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'CLOSE' });
    await app.close();

    expect(res.status).toBe(200);
    expect(terminés(app).map((e) => ({ room: e.room, payload: e.payload })).sort((a, b) => a.room.localeCompare(b.room))).toEqual([
      { room: `user:${AUTRE}`, payload: { userId: MOI } },
      { room: `user:${MOI}`, payload: { userId: AUTRE } },
    ]);
    expect(terminés(app).every((e) => Object.keys(e.payload as object).sort().join(',') === 'userId')).toBe(true);
  });

  it('sortir (Public) est une sortie du Sang comme une autre', async () => {
    const app = await appli({ liens: [lien('BLOOD', 'BLOOD')] });
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'PUBLIC' });
    await app.close();

    expect(res.status).toBe(200);
    expect(terminés(app)).toHaveLength(2);
  });

  it('aucune notification ne part : la baisse reste silencieuse', async () => {
    const app = await appli({ liens: [lien('BLOOD', 'BLOOD')] });
    await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'CLOSE' });
    await app.close();

    expect(Object.values(app.notifier).flatMap((fn) => fn.mock.calls)).toEqual([]);
  });

  it('une baisse qui ne passe pas sous le Sang ne dit rien', async () => {
    const app = await appli({ liens: [lien('CLOSE', 'CLOSE')] });
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'FRIEND' });
    await app.close();

    expect(res.status).toBe(200);
    expect(terminés(app)).toEqual([]);
  });
});
