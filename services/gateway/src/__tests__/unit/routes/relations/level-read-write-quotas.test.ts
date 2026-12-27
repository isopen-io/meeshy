/**
 * Sur un Redis partagé, lire ses liens ne prend rien sur le droit d'en baisser un (#26646).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { relationsRoutes } from '../../../../routes/relations';
import { relationsLevelRoutes } from '../../../../routes/relations/level';
import { FakeRedisCounter } from '../../../helpers/fake-redis-counter';
import { AUTRE, buildRelationApp, lien } from '../../../helpers/relation-app';

const PREFIX = '/api/v1/relations';

const appOnSharedRedis = () => buildRelationApp(async (app) => {
  Object.assign(app, { redis: new FakeRedisCounter() });
  await app.register(relationsRoutes, { prefix: PREFIX });
  await app.register(relationsLevelRoutes, { prefix: PREFIX });
}, { liens: [lien('FRIEND', 'FRIEND')] });

const times = async (count: number, act: () => Promise<{ readonly status: number }>): Promise<readonly number[]> => {
  const statuses: number[] = [];
  for (let turn = 0; turn < count; turn += 1) statuses.push((await act()).status);
  return statuses;
};

describe('les quotas du niveau d’un lien', () => {
  it('trente lectures dans la minute laissent passer une baisse', async () => {
    const app = await appOnSharedRedis();
    const reads = await times(30, () => app.call('GET', `${PREFIX}/${AUTRE}`));
    const lowered = await app.call('POST', `${PREFIX}/${AUTRE}/level`, { level: 'ACQUAINTANCE' });
    await app.close();

    expect(new Set(reads)).toEqual(new Set([200]));
    expect(lowered.status).toBe(200);
  });

  it('trente baisses restent la limite, et ne prennent rien sur les lectures', async () => {
    const app = await appOnSharedRedis();
    const lowering = () => app.call('POST', `${PREFIX}/${AUTRE}/level`, { level: 'ACQUAINTANCE' });
    const allowed = await times(30, lowering);
    const refused = await lowering();
    const reads = await times(120, () => app.call('GET', `${PREFIX}/${AUTRE}`));
    await app.close();

    expect(allowed).not.toContain(429);
    expect(refused.status).toBe(429);
    expect(new Set(reads)).toEqual(new Set([200]));
  });
});
