/**
 * #19397 — ce que j'accorde à UNE personne se met à jour sur MES autres appareils.
 *
 * Après chaque écriture ACCEPTÉE de `PUT /relations/:userId/settings`,
 * `PUT /relations/:userId/battery/settings` et `PUT /relations/:userId/phone-reachability/settings`,
 * un `relation:settings-changed` part vers la SEULE room de l'acteur. Sa charge ne porte
 * que l'identifiant de l'autre, la famille de réglages à relire et l'heure : aucune valeur
 * de réglage. Jamais vers l'autre — un retrait ne le prévient pas (RG-07, #19366).
 * Une écriture refusée (400, 404, 409) n'émet rien.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => {
  const logger = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
  return { enhancedLogger: { ...logger, child: () => logger } };
});
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const cache = new Map<string, string>();
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({
    get: async (key: string) => cache.get(key) ?? null,
    getStrict: async (key: string) => cache.get(key) ?? null,
    set: async (key: string, value: string) => { cache.set(key, value); },
    setStrict: async (key: string, value: string) => { cache.set(key, value); },
    setnx: async (key: string, value: string) => {
      if (cache.has(key)) return false;
      cache.set(key, value);
      return true;
    },
    del: async (key: string) => { cache.delete(key); },
    keys: async () => [...cache.keys()],
  }),
}));

jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn(async (args: { op: () => Promise<unknown> }) => args.op()),
}));

jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({ sendToUser: async () => [] }),
}));

jest.mock('../../../../services/bloodLocation/bloodProximityRetraction', () => ({
  bloodProximityRetractorOf: () => async () => 0,
}));

import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { BLOOD_BUNDLE_VERSION } from '@meeshy/shared/utils/blood-bundle';
import { relationsRoutes } from '../../../../routes/relations';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, buildBringApp, lien, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const appli = (options: BringAppOptions = { liens: [lien('CLOSE', 'CLOSE')] }): Promise<BringTestApp> =>
  buildBringApp(async (a) => { await a.register(relationsRoutes, { prefix: '/api/v1/relations' }); }, options);

function avecSessions(app: BringTestApp): BringTestApp {
  app.prisma.userSession = { findMany: jest.fn(async () => []) };
  app.prisma.conversation = { findMany: jest.fn(async () => []) };
  const egal = (value: unknown, condition: unknown) =>
    condition !== null && typeof condition === 'object' && 'in' in condition ? (condition as { in: unknown[] }).in.includes(value) : value === condition;
  app.prisma.relationFeatureSetting.findMany = jest.fn(async (args: { where: Record<string, unknown> }) =>
    [...app.reglages.values()].filter((row) => Object.entries(args.where).every(([colonne, condition]) => egal(row[colonne], condition))));
  app.prisma.relationFeatureSetting.findFirst = jest.fn(async (args: { where: { ownerId: string; otherId: string } }) => app.reglages.get(`${args.where.ownerId}:${args.where.otherId}`) ?? null);
  return app;
}

const CHANGE = SERVER_EVENTS.RELATION_SETTINGS_CHANGED;
const changements = (app: BringTestApp) => app.emissions.filter((e) => e.event === CHANGE);

beforeEach(() => { cache.clear(); freezeClock(NOW); });
afterEach(() => thawClock());

describe('#19397 — réglages par personne', () => {
  it('une écriture acceptée prévient MA seule room : l\'autre, la famille à relire, l\'heure', async () => {
    const app = await appli();
    const res = await app.call('PUT', `/api/v1/relations/${AUTRE}/settings`, { talkieBlocked: true }, MOI);
    await app.close();

    expect(res.status).toBe(200);
    expect(changements(app)).toEqual([{ room: ROOMS.user(MOI), event: CHANGE, payload: { userId: AUTRE, scope: 'person', at: NOW.toISOString() } }]);
  });

  it('un retrait de partage ne prévient pas l\'autre : aucune émission de ce nom vers sa room', async () => {
    const app = await appli({ liens: [lien('BLOOD', 'BLOOD')], reglages: [{ ownerId: MOI, otherId: AUTRE, bringBlockedAt: null, locationShared: true }] });
    await app.call('PUT', `/api/v1/relations/${AUTRE}/settings`, { locationShared: false }, MOI);
    await app.close();

    expect(changements(app).map((e) => e.room)).toEqual([ROOMS.user(MOI)]);
  });

  it('un corps refusé (400) n\'émet rien', async () => {
    const app = await appli();
    const res = await app.call('PUT', `/api/v1/relations/${AUTRE}/settings`, { inconnu: true }, MOI);
    await app.close();

    expect(res.status).toBe(400);
    expect(changements(app)).toEqual([]);
  });

  it('un blocage sans lien (404) n\'émet rien', async () => {
    const app = await appli({ liens: [] });
    const res = await app.call('PUT', `/api/v1/relations/${AUTRE}/settings`, { bringBlocked: true }, MOI);
    await app.close();

    expect(res.status).toBe(404);
    expect(changements(app)).toEqual([]);
  });

  it('une lecture n\'émet rien', async () => {
    const app = await appli();
    await app.call('GET', `/api/v1/relations/${AUTRE}/settings`, undefined, MOI);
    await app.close();

    expect(changements(app)).toEqual([]);
  });
});

describe('#19397 — batterie et injoignabilité', () => {
  it('la batterie : `scope: battery`, vers ma seule room', async () => {
    const app = avecSessions(await appli({ liens: [lien('BLOOD', 'BLOOD')] }));
    const res = await app.call('PUT', `/api/v1/relations/${AUTRE}/battery/settings`, { receive: 'critical' }, MOI);
    await app.close();

    expect(res.status).toBe(200);
    expect(changements(app)).toEqual([{ room: ROOMS.user(MOI), event: CHANGE, payload: { userId: AUTRE, scope: 'battery', at: NOW.toISOString() } }]);
  });

  it('l\'injoignabilité : `scope: phone-reachability`, vers ma seule room', async () => {
    const app = avecSessions(await appli());
    const res = await app.call('PUT', `/api/v1/relations/${AUTRE}/phone-reachability/settings`, { shared: false }, MOI);
    await app.close();

    expect(res.status).toBe(200);
    expect(changements(app)).toEqual([{ room: ROOMS.user(MOI), event: CHANGE, payload: { userId: AUTRE, scope: 'phone-reachability', at: NOW.toISOString() } }]);
  });

  it('un réglage illisible (400) n\'émet rien, sur les deux routes', async () => {
    const app = avecSessions(await appli());
    await app.call('PUT', `/api/v1/relations/${AUTRE}/battery/settings`, {}, MOI);
    await app.call('PUT', `/api/v1/relations/${AUTRE}/phone-reachability/settings`, { shared: true, extra: 1 }, MOI);
    await app.close();

    expect(changements(app)).toEqual([]);
  });

  it('entre Sangs verrouillés, une coupure refusée (409) n\'émet rien, sur les trois routes', async () => {
    const app = avecSessions(await appli({
      liens: [lien('BLOOD', 'BLOOD')],
      reglages: [{ ownerId: MOI, otherId: AUTRE, bringBlockedAt: null, bloodBundleAcceptedAt: NOW, bloodBundleVersion: BLOOD_BUNDLE_VERSION }],
    }));
    const reponses = [
      await app.call('PUT', `/api/v1/relations/${AUTRE}/settings`, { talkieBlocked: true }, MOI),
      await app.call('PUT', `/api/v1/relations/${AUTRE}/battery/settings`, { shared: false }, MOI),
      await app.call('PUT', `/api/v1/relations/${AUTRE}/phone-reachability/settings`, { shared: false }, MOI),
    ];
    await app.close();

    expect(reponses.map((r) => r.status)).toEqual([409, 409, 409]);
    expect(changements(app)).toEqual([]);
  });
});
