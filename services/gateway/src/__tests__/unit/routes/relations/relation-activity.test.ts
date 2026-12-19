/**
 * MES PAS DU JOUR par REST (#18750, SAN-04) — le rapport de l'appareil, l'accord explicite propre à
 * l'activité et son retrait, le rattrapage et l'exclusion par personne. Chaque réponse traverse le VRAI
 * sérialiseur : un champ servi est un champ déclaré, et rien d'autre ne sort.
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
const verrou = { pris: false };
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({
    get: async (key: string) => cache.get(key) ?? null,
    set: async (key: string, value: string) => { cache.set(key, value); },
    setnx: async (key: string, value: string) => {
      if (verrou.pris || cache.has(key)) return false;
      cache.set(key, value);
      return true;
    },
    del: async (key: string) => { cache.delete(key); },
    keys: async () => [...cache.keys()],
  }),
}));

const pushes: unknown[] = [];
jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({ sendToUser: async (options: never) => { pushes.push(options); return [{ success: true }]; } }),
}));

import { ACTIVITY_CONSENT_VERSION } from '@meeshy/shared/types/activity';
import { UNWELL_CONSENT_VERSION } from '@meeshy/shared/types/unwell';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { relationsRoutes } from '../../../../routes/relations';
import deviceActivityMeRoutes from '../../../../routes/me/device-activity';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, buildBringApp, lien, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const appli = (options: BringAppOptions = { liens: [lien('BLOOD', 'BLOOD')] }): Promise<BringTestApp> =>
  buildBringApp(async (a) => {
    await a.register(relationsRoutes, { prefix: '/api/v1/relations' });
    await a.register(deviceActivityMeRoutes, { prefix: '/api/v1/me' });
  }, options);

function avecDoubles(app: BringTestApp, options: { readonly consenti?: boolean } = {}) {
  app.prisma.userSession = { findMany: jest.fn(async () => []) };
  app.prisma.conversation = { findMany: jest.fn(async () => []) };
  const egal = (value: unknown, condition: unknown) =>
    condition !== null && typeof condition === 'object' && 'in' in condition ? (condition as { in: unknown[] }).in.includes(value) : value === condition;
  app.prisma.relationFeatureSetting.findMany = jest.fn(async (args: { where: Record<string, unknown> }) =>
    [...app.reglages.values()].filter((row) => Object.entries(args.where).every(([colonne, condition]) => egal(row[colonne], condition))));
  app.prisma.user.update = jest.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
    const user = app.users.get(args.where.id)!;
    Object.assign(user, args.data);
    return user;
  });
  if (options.consenti !== false) Object.assign(app.users.get(MOI)!, { activitySharingConsentedAt: new Date('2026-10-01T00:00:00.000Z'), activitySharingConsentVersion: ACTIVITY_CONSENT_VERSION });
  return app;
}

const JOUR = NOW.toISOString().slice(0, 10);
const rapport = (steps: number, extra: Record<string, unknown> = {}) => ({ day: JOUR, steps, distanceMeters: 4_249, timezone: 'UTC', ...extra });
const ETAT = { userId: MOI, day: JOUR, steps: 6_400, distanceMeters: 4_200, updatedAt: NOW.toISOString(), expiresAt: '2026-11-01T02:00:00.000Z' };

beforeEach(() => { cache.clear(); verrou.pris = false; pushes.length = 0; freezeClock(NOW); });
afterEach(() => thawClock());

describe('le rapport de l\'appareil', () => {
  it('sans accord propre à l\'activité — même avec celui du malaise : 403 ACTIVITY_CONSENT_REQUIRED, rien n\'est servi', async () => {
    const app = avecDoubles(await appli(), { consenti: false });
    Object.assign(app.users.get(MOI)!, { unwellAlertConsentedAt: new Date('2026-10-01T00:00:00.000Z'), unwellAlertConsentVersion: UNWELL_CONSENT_VERSION });
    const refus = await app.call('POST', '/api/v1/me/device/activity', rapport(6_432), MOI);
    const tous = await app.call('GET', '/api/v1/relations/activity', undefined, AUTRE);
    await app.close();
    expect([refus.status, refus.body.code]).toEqual([403, 'ACTIVITY_CONSENT_REQUIRED']);
    expect(tous.body.data).toEqual({ items: [] });
    expect(app.emissions).toEqual([]);
  });

  it('un champ de trop, un nombre absurde, un fuseau inconnu : 400 ; un jour qui n\'est pas le jour local : 400 ACTIVITY_REPORT_WRONG_DAY', async () => {
    const app = avecDoubles(await appli());
    const deTrop = await app.call('POST', '/api/v1/me/device/activity', rapport(6_432, { heartRate: 80 }), MOI);
    const absurde = await app.call('POST', '/api/v1/me/device/activity', rapport(200_001), MOI);
    const loin = await app.call('POST', '/api/v1/me/device/activity', rapport(10, { distanceMeters: 300_001 }), MOI);
    const fuseau = await app.call('POST', '/api/v1/me/device/activity', rapport(10, { timezone: 'Mars/Olympus' }), MOI);
    const veille = await app.call('POST', '/api/v1/me/device/activity', rapport(10, { day: '2026-10-29' }), MOI);
    await app.close();
    expect([deTrop.status, absurde.status, loin.status, fuseau.status]).toEqual([400, 400, 400, 400]);
    expect([veille.status, veille.body.code]).toEqual([400, 'ACTIVITY_REPORT_WRONG_DAY']);
    expect(app.emissions).toEqual([]);
  });

  it('avec accord : arrondi, servi au Sang par défaut (événement, rattrapage) ; la même centaine ne réémet rien ; jamais un push', async () => {
    const app = avecDoubles(await appli());
    const ack = await app.call('POST', '/api/v1/me/device/activity', rapport(6_432), MOI);
    const meme = await app.call('POST', '/api/v1/me/device/activity', rapport(6_499), MOI);
    const tous = await app.call('GET', '/api/v1/relations/activity', undefined, AUTRE);
    await app.close();
    expect(ack.body).toEqual({ success: true, data: { recorded: true, steps: 6_400, distanceMeters: 4_200 } });
    expect(meme.body).toEqual({ success: true, data: { recorded: false, steps: 6_400, distanceMeters: 4_200 } });
    expect(tous.body.data).toEqual({ items: [ETAT] });
    expect(app.emissions).toEqual([{ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.ACTIVITY_UPDATED, payload: { userId: MOI, state: ETAT } }]);
    expect(pushes).toEqual([]);
  });

  it('sans distance connue, la distance n\'est ni servie ni inventée', async () => {
    const app = avecDoubles(await appli());
    const ack = await app.call('POST', '/api/v1/me/device/activity', { day: JOUR, steps: 120, timezone: 'UTC' }, MOI);
    const tous = await app.call('GET', '/api/v1/relations/activity', undefined, AUTRE);
    await app.close();
    expect(ack.body.data).toEqual({ recorded: true, steps: 100 });
    expect(tous.body.data.items[0]).not.toHaveProperty('distanceMeters');
  });
});

describe('l\'accord et les réglages', () => {
  it('rien par défaut ; l\'accord se donne sur la version courante, puis se retire (200) en effaçant l\'état chez tous', async () => {
    const app = avecDoubles(await appli(), { consenti: false });
    const avant = await app.call('GET', '/api/v1/me/device/activity/settings', undefined, MOI);
    const perime = await app.call('PUT', '/api/v1/me/device/activity/settings', { consented: true, version: '2000-01-01' }, MOI);
    const accord = await app.call('PUT', '/api/v1/me/device/activity/settings', { consented: true, version: ACTIVITY_CONSENT_VERSION }, MOI);
    await app.call('POST', '/api/v1/me/device/activity', rapport(6_432), MOI);
    const retrait = await app.call('PUT', '/api/v1/me/device/activity/settings', { consented: false }, MOI);
    const tous = await app.call('GET', '/api/v1/relations/activity', undefined, AUTRE);
    const apres = await app.call('POST', '/api/v1/me/device/activity', rapport(7_000), MOI);
    await app.close();
    expect(avant.body.data).toEqual({ consentedAt: null, consentVersion: null, currentVersion: ACTIVITY_CONSENT_VERSION });
    expect([perime.status, perime.body.code]).toEqual([400, 'ACTIVITY_CONSENT_VERSION_STALE']);
    expect(accord.body.data).toEqual({ consentedAt: NOW.toISOString(), consentVersion: ACTIVITY_CONSENT_VERSION, currentVersion: ACTIVITY_CONSENT_VERSION });
    expect(retrait.status).toBe(200);
    expect(retrait.body.data).toEqual({ consentedAt: null, consentVersion: null, currentVersion: ACTIVITY_CONSENT_VERSION });
    expect(app.emissions.at(-1)).toEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.ACTIVITY_CLEARED, payload: { userId: MOI } });
    expect(tous.body.data).toEqual({ items: [] });
    expect([apres.status, apres.body.code]).toEqual([403, 'ACTIVITY_CONSENT_REQUIRED']);
  });

  it('sous 15 ans déclarés, l\'accord est refusé (403 ACTIVITY_CONSENT_MINOR)', async () => {
    const app = avecDoubles(await appli({ liens: [lien('BLOOD', 'BLOOD')], personnes: { [MOI]: { birthDate: new Date(Date.UTC(NOW.getUTCFullYear() - 14, 0, 1)) } } }), { consenti: false });
    const refus = await app.call('PUT', '/api/v1/me/device/activity/settings', { consented: true, version: ACTIVITY_CONSENT_VERSION }, MOI);
    await app.close();
    expect([refus.status, refus.body.code]).toEqual([403, 'ACTIVITY_CONSENT_MINOR']);
    expect(app.users.get(MOI)?.activitySharingConsentedAt ?? null).toBeNull();
  });

  it('au Sang, servi par défaut et excluable (200, sans verrou) : l\'exclu perd l\'état ; au Proche, rien', async () => {
    const app = avecDoubles(await appli());
    const avant = await app.call('GET', `/api/v1/relations/${AUTRE}/activity/settings`, undefined, MOI);
    await app.call('POST', '/api/v1/me/device/activity', rapport(6_432), MOI);
    const ferme = await app.call('PUT', `/api/v1/relations/${AUTRE}/activity/settings`, { shared: false }, MOI);
    const illisible = await app.call('PUT', `/api/v1/relations/${AUTRE}/activity/settings`, { shared: 'non' }, MOI);
    await app.close();
    expect(avant.body.data).toMatchObject({ userId: AUTRE, shared: true, lockedByLevel: false });
    expect([ferme.status, ferme.body.data.shared]).toEqual([200, false]);
    expect(illisible.status).toBe(400);
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).toMatchObject({ activityShared: false });
    expect(app.emissions.map((e) => e.event)).toEqual([SERVER_EVENTS.ACTIVITY_UPDATED, SERVER_EVENTS.ACTIVITY_CLEARED]);
    const proche = avecDoubles(await appli({ liens: [lien('CLOSE', 'CLOSE')] }));
    const lu = await proche.call('GET', `/api/v1/relations/${AUTRE}/activity/settings`, undefined, MOI);
    await proche.call('POST', '/api/v1/me/device/activity', rapport(6_432), MOI);
    const rien = await proche.call('GET', '/api/v1/relations/activity', undefined, AUTRE);
    await proche.close();
    expect(lu.body.data).toMatchObject({ shared: false });
    expect(rien.body.data).toEqual({ items: [] });
  });

  it('exclure quand le verrou de l\'émetteur reste pris : l\'exclusion est écrite, 503 ACTIVITY_BUSY pour rejouer l\'effacement (audit #18750)', async () => {
    const app = avecDoubles(await appli());
    await app.call('POST', '/api/v1/me/device/activity', rapport(6_432), MOI);
    verrou.pris = true;
    const ferme = await app.call('PUT', `/api/v1/relations/${AUTRE}/activity/settings`, { shared: false }, MOI);
    await app.close();
    expect([ferme.status, ferme.body.code]).toEqual([503, 'ACTIVITY_BUSY']);
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).toMatchObject({ activityShared: false });
  });
});
