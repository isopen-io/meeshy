/**
 * #14477 — une ligne `RelationFeatureSetting` née d'un BLOCAGE (ou d'un autre
 * réglage sans consentement de rituel) ne porte AUCUNE date de consentement :
 * `consentedAt` ne se pose que par le rituel du Sang ou l'accord d'équipe
 * (#16642), jamais par le défaut `now()` du schéma.
 *
 * Le double `bring-app` ne matérialise pas les défauts Prisma : les assertions
 * sur `create` / `update` prouvent que la ROUTE ne pose pas le champ, et le
 * garde de schéma prouve que le défaut qui le fabriquait a disparu — ensemble,
 * les deux ferment la seule source restante de fausse preuve.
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

const pushes: Array<Record<string, any>> = [];
jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({
    sendToUser: async (options: Record<string, unknown>) => { pushes.push(options); return []; },
  }),
}));

jest.mock('../../../../services/bloodLocation/bloodProximityRetraction', () => ({
  bloodProximityRetractorOf: () => async () => 0,
}));

import { readFileSync } from 'fs';
import { join } from 'path';
import { bringRoutes } from '../../../../routes/bring';
import { relationsRoutes } from '../../../../routes/relations';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, buildBringApp, lien, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const appli = (options: BringAppOptions = {}): Promise<BringTestApp> =>
  buildBringApp(async (a) => {
    await a.register(bringRoutes, { prefix: '/api/v1/bring' });
    await a.register(relationsRoutes, { prefix: '/api/v1/relations' });
  }, options);

const regler = (app: BringTestApp, body: unknown, other = AUTRE, as = MOI) =>
  app.call('PUT', `/api/v1/relations/${other}/settings`, body, as);

type UpsertCall = { readonly create: Record<string, unknown>; readonly update: Record<string, unknown> };
const upserts = (app: BringTestApp): UpsertCall[] =>
  app.prisma.relationFeatureSetting.upsert.mock.calls.map((call: [UpsertCall]) => call[0]);

const AU_RITUEL = new Date('2026-10-01T00:00:00.000Z');
const TOUT_PARTAGE = { listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true };
const ligneRituelle = (): BringAppOptions => ({
  liens: [lien('BLOOD', 'BLOOD')],
  reglages: [
    { ownerId: MOI, otherId: AUTRE, bringBlockedAt: null, consentedAt: AU_RITUEL, ...TOUT_PARTAGE },
    { ownerId: AUTRE, otherId: MOI, bringBlockedAt: null, consentedAt: AU_RITUEL, ...TOUT_PARTAGE },
  ],
});

beforeEach(() => { cache.clear(); pushes.length = 0; freezeClock(NOW); });
afterEach(() => thawClock());

describe('#14477 — le schéma ne fabrique plus de date de consentement', () => {
  it('`consentedAt` de `RelationFeatureSetting` est nullable, sans défaut `now()`', () => {
    const schema = readFileSync(join(__dirname, '../../../../../../../packages/shared/prisma/schema.prisma'), 'utf8');
    const bloc = /^model RelationFeatureSetting \{([\s\S]*?)^\}/m.exec(schema)?.[1];
    expect(bloc).toBeDefined();
    const ligne = bloc!.split('\n').find((l) => /^\s*consentedAt\s/.test(l));
    expect(ligne).toBeDefined();
    expect(ligne!.trim()).toMatch(/^consentedAt\s+DateTime\?\s*$/);
    expect(ligne).not.toContain('@default(now())');
  });
});

describe('#14477 — une ligne née d’un blocage ne porte pas de `consentedAt`', () => {
  it.each([
    ['bringBlocked', 'bringBlockedAt'],
    ['talkieBlocked', 'talkieBlockedAt'],
    ['togetherBlocked', 'togetherBlockedAt'],
    ['bloodLocationMuted', 'bloodLocationMutedAt'],
  ] as const)('%s: true sur une paire liée sans ligne date le blocage, sans consentement', async (flag, dateColumn) => {
    const app = await appli({ liens: [lien('CLOSE', 'CLOSE')] });
    const res = await regler(app, { [flag]: true });
    const appels = upserts(app);
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ [flag]: true });
    expect(appels).toHaveLength(1);
    expect(appels[0].create).not.toHaveProperty('consentedAt');
    expect(appels[0].update).not.toHaveProperty('consentedAt');
    expect(appels[0].create[dateColumn]).toEqual(NOW);
    expect(appels[0].update[dateColumn]).toEqual(NOW);
    const ligne = app.reglages.get(`${MOI}:${AUTRE}`)!;
    expect(ligne[dateColumn]).toEqual(NOW);
    expect(ligne).not.toHaveProperty('consentedAt');
  });

  it('retirer la catégorie d’écoute sans ligne écrit le refus daté, sans consentement', async () => {
    const app = await appli({ liens: [lien('CLOSE', 'CLOSE')] });
    const res = await regler(app, { listeningCategoryShared: false });
    const appels = upserts(app);
    await app.close();

    expect(res.status).toBe(200);
    expect(appels).toHaveLength(1);
    expect(appels[0].create).not.toHaveProperty('consentedAt');
    expect(appels[0].update).not.toHaveProperty('consentedAt');
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).toMatchObject({ listeningCategoryShared: false, listeningCategoryWithdrawnAt: NOW });
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).not.toHaveProperty('consentedAt');
  });

  it('bloquer sur une ligne du rituel garde `consentedAt` inchangé, seule la date de blocage s’écrit', async () => {
    const app = await appli(ligneRituelle());
    const res = await regler(app, { bringBlocked: true });
    const appels = upserts(app);
    await app.close();

    expect(res.status).toBe(200);
    expect(appels).toHaveLength(1);
    expect(appels[0].update).not.toHaveProperty('consentedAt');
    expect(appels[0].create).not.toHaveProperty('consentedAt');
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).toMatchObject({ consentedAt: AU_RITUEL, bringBlockedAt: NOW, ...TOUT_PARTAGE });
  });

  it.each([
    ['bringBlocked', 'bringBlockedAt'],
    ['talkieBlocked', 'talkieBlockedAt'],
    ['togetherBlocked', 'togetherBlockedAt'],
    ['bloodLocationMuted', 'bloodLocationMutedAt'],
  ] as const)('débloquer %s sans ligne ne crée rien et n’ajoute aucune date', async (flag, dateColumn) => {
    const app = await appli({ liens: [lien('CLOSE', 'CLOSE')] });
    const res = await regler(app, { [flag]: false });
    const ecritures = app.prisma.relationFeatureSetting.updateMany.mock.calls;
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ [flag]: false });
    expect(app.prisma.relationFeatureSetting.upsert).not.toHaveBeenCalled();
    expect(app.reglages.size).toBe(0);
    expect(ecritures).toHaveLength(1);
    expect(ecritures[0][0].data).toEqual({ [dateColumn]: null });
    expect(ecritures[0][0].data).not.toHaveProperty('consentedAt');
  });

  it.each([
    ['bringBlocked', 'bringBlockedAt'],
    ['talkieBlocked', 'talkieBlockedAt'],
  ] as const)('bloquer %s sans lien reste 404, sans ligne ni consentement', async (flag, _dateColumn) => {
    const app = await appli();
    const res = await regler(app, { [flag]: true });
    await app.close();

    expect(res.status).toBe(404);
    expect(app.reglages.size).toBe(0);
    expect(app.prisma.relationFeatureSetting.upsert).not.toHaveBeenCalled();
  });

  it('l’accord d’équipe pose toujours `consentedAt` explicitement — seul le défaut disparaît', async () => {
    const app = await appli({ personnes: { [MOI]: { role: 'MODERATOR' }, [AUTRE]: { role: 'ADMIN' } } });
    const res = await regler(app, { locationShared: true });
    const appels = upserts(app);
    await app.close();

    expect(res.status).toBe(200);
    expect(appels).toHaveLength(1);
    expect(appels[0].create).toMatchObject({ consentedAt: NOW, locationShared: true });
    expect(appels[0].update).toMatchObject({ consentedAt: NOW, locationShared: true });
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).toMatchObject({ consentedAt: NOW, locationShared: true });
  });
});
