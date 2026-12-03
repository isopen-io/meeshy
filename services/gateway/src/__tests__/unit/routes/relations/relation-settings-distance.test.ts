/**
 * LA DISTANCE D'UN SANG SUIT LES RÉGLAGES DE POSITION par personne (#18752) : retirer ou accorder sa
 * position, ou couper celle de l'autre en réception, rejoue la distance de la PAIRE ; un réglage qui ne
 * touche pas la position n'y touche pas.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));

const cache = new Map<string, string>();
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({
    get: async (key: string) => cache.get(key) ?? null,
    set: async (key: string, value: string) => { cache.set(key, value); },
    setnx: async (key: string, value: string) => {
      if (cache.has(key)) return false;
      cache.set(key, value);
      return true;
    },
    del: async (key: string) => { cache.delete(key); },
  }),
}));
jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn(async (args: { op: () => Promise<unknown> }) => args.op()),
}));
jest.mock('../../../../services/bloodLocation/bloodProximityRetraction', () => ({
  bloodProximityRetractorOf: () => async () => 0,
}));

const between = jest.fn(async (_params: unknown, _pair: { userA: string; userB: string }) => undefined);
jest.mock('../../../../services/bloodDistance/bloodDistanceDeps', () => ({
  ...(jest.requireActual('../../../../services/bloodDistance/bloodDistanceDeps') as object),
  refreshBloodDistanceBetweenOf: (params: unknown, pair: { userA: string; userB: string }) => between(params, pair),
}));

import { relationsRoutes } from '../../../../routes/relations';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, buildBringApp, lien, type BringTestApp } from '../../../helpers/bring-app';

const appli = (): Promise<BringTestApp> =>
  buildBringApp(async (a) => { await a.register(relationsRoutes, { prefix: '/api/v1/relations' }); }, { liens: [lien('BLOOD', 'BLOOD')] });

const regler = (app: BringTestApp, body: unknown) => app.call('PUT', `/api/v1/relations/${MOI}/settings`, body, AUTRE);

beforeEach(() => { cache.clear(); between.mockClear(); freezeClock(NOW); });
afterEach(() => thawClock());

describe('les réglages de position rejouent la distance de la paire', () => {
  it.each([
    [{ locationHistoryShared: false }],
    [{ locationShared: false }],
    [{ bloodLocationMuted: true }],
    [{ bloodLocationMuted: false }],
  ])('%j rejoue la paire', async (body) => {
    const app = await appli();
    const res = await regler(app, body);
    await app.close();

    expect(res.status).toBe(200);
    expect(between.mock.calls.map(([, pair]) => pair)).toEqual([{ userA: AUTRE, userB: MOI }]);
  });

  it('un réglage étranger à la position n\'y touche pas', async () => {
    const app = await appli();
    await regler(app, { talkieBlocked: true });
    await app.close();

    expect(between).not.toHaveBeenCalled();
  });
});
