/**
 * LE SOMMEIL DÉDUIT par REST (#18740, TEL-04) — le rapport de l'appareil, l'accord explicite propre au
 * sommeil et son retrait, le rattrapage et l'accord par personne. Chaque réponse traverse le VRAI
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
    keys: async () => [...cache.keys()],
  }),
}));

const pushes: unknown[] = [];
jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({ sendToUser: async (options: unknown) => { pushes.push(options); return []; } }),
}));

import { SLEEP_CONSENT_VERSION } from '@meeshy/shared/types/sleep';
import { FALL_CONSENT_VERSION } from '@meeshy/shared/types/fall-detection';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { relationsRoutes } from '../../../../routes/relations';
import deviceSleepMeRoutes from '../../../../routes/me/device-sleep';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, buildBringApp, lien, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const DEBUT = new Date(NOW.getTime() - 43 * 60_000 - 13_000);
const floor5 = (date: Date) => new Date(Math.floor(date.getTime() / 300_000) * 300_000).toISOString();
const partage = { ownerId: MOI, otherId: AUTRE, sleepShared: true };

const appli = (options: BringAppOptions = { liens: [lien('CLOSE', 'CLOSE')], reglages: [partage] }): Promise<BringTestApp> =>
  buildBringApp(async (a) => {
    await a.register(relationsRoutes, { prefix: '/api/v1/relations' });
    await a.register(deviceSleepMeRoutes, { prefix: '/api/v1/me' });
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
  if (options.consenti !== false) Object.assign(app.users.get(MOI)!, { sleepSharingConsentedAt: new Date('2026-11-01T00:00:00.000Z'), sleepSharingConsentVersion: SLEEP_CONSENT_VERSION });
  return app;
}

const rapport = (state: 'asleep' | 'awake', source: 'inferred' | 'manual' = 'manual', since: Date = DEBUT) => ({ state, since: since.toISOString(), source });

beforeEach(() => { cache.clear(); pushes.length = 0; freezeClock(NOW); });
afterEach(() => thawClock());

describe('le rapport de l\'appareil', () => {
  it('sans accord propre au sommeil — même avec celui de la chute : 403 SLEEP_CONSENT_REQUIRED, rien n\'est servi', async () => {
    const app = avecDoubles(await appli(), { consenti: false });
    Object.assign(app.users.get(MOI)!, { fallAlertConsentedAt: new Date('2026-11-01T00:00:00.000Z'), fallAlertConsentVersion: FALL_CONSENT_VERSION });
    const refus = await app.call('POST', '/api/v1/me/device/sleep', rapport('asleep'), MOI);
    const tous = await app.call('GET', '/api/v1/relations/sleep', undefined, AUTRE);
    await app.close();
    expect([refus.status, refus.body.code]).toEqual([403, 'SLEEP_CONSENT_REQUIRED']);
    expect(tous.body.data).toEqual({ items: [] });
  });

  it('un champ de plus (charge, durée, mesure), un début trop vieux ou dans le futur : 400', async () => {
    const app = avecDoubles(await appli());
    const extra = await app.call('POST', '/api/v1/me/device/sleep', { ...rapport('asleep'), charging: true }, MOI);
    const vieux = await app.call('POST', '/api/v1/me/device/sleep', rapport('asleep', 'manual', new Date(NOW.getTime() - 25 * 3600_000)), MOI);
    const futur = await app.call('POST', '/api/v1/me/device/sleep', rapport('asleep', 'manual', new Date(NOW.getTime() + 30 * 60_000)), MOI);
    await app.close();
    expect(extra.status).toBe(400);
    expect([vieux.status, vieux.body.code]).toEqual([400, 'SLEEP_REPORT_TOO_OLD']);
    expect([futur.status, futur.body.code]).toEqual([400, 'SLEEP_REPORT_IN_FUTURE']);
  });

  it('avec accord : le Proche reçoit l\'état champ par champ, le rattrapage le sert, aucun push', async () => {
    const app = avecDoubles(await appli());
    const ack = await app.call('POST', '/api/v1/me/device/sleep', rapport('asleep'), MOI);
    const tous = await app.call('GET', '/api/v1/relations/sleep', undefined, AUTRE);
    await app.close();
    const etat = { userId: MOI, state: 'asleep', since: floor5(DEBUT), source: 'manual', expiresAt: new Date(Math.ceil(NOW.getTime() / 300_000) * 300_000 + 960 * 60_000).toISOString() };
    expect(ack.body).toEqual({ success: true, data: { recorded: true } });
    expect(tous.body.data).toEqual({ items: [etat] });
    expect(app.emissions).toContainEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.SLEEP_UPDATED, payload: { userId: MOI, state: etat } });
    expect(pushes).toEqual([]);
  });

  it('une inférence d\'un appareil qui n\'est pas le téléphone suivi : 200, rien de rangé', async () => {
    const app = avecDoubles(await appli());
    const ack = await app.call('POST', '/api/v1/me/device/sleep', rapport('asleep', 'inferred'), MOI);
    await app.close();
    expect(ack.body).toEqual({ success: true, data: { recorded: false } });
    expect(app.emissions).toEqual([]);
  });
});

describe('l\'accord et les réglages', () => {
  it('rien par défaut ; l\'accord se donne sur la version courante, puis se retire (200) en effaçant l\'état chez tous', async () => {
    const app = avecDoubles(await appli(), { consenti: false });
    const avant = await app.call('GET', '/api/v1/me/device/sleep/settings', undefined, MOI);
    const perime = await app.call('PUT', '/api/v1/me/device/sleep/settings', { consented: true, version: '2000-01-01' }, MOI);
    const accord = await app.call('PUT', '/api/v1/me/device/sleep/settings', { consented: true, version: SLEEP_CONSENT_VERSION }, MOI);
    await app.call('POST', '/api/v1/me/device/sleep', rapport('asleep'), MOI);
    const retrait = await app.call('PUT', '/api/v1/me/device/sleep/settings', { consented: false }, MOI);
    const tous = await app.call('GET', '/api/v1/relations/sleep', undefined, AUTRE);
    const apres = await app.call('POST', '/api/v1/me/device/sleep', rapport('awake'), MOI);
    await app.close();
    expect(avant.body.data).toEqual({ consentedAt: null, consentVersion: null, currentVersion: SLEEP_CONSENT_VERSION });
    expect([perime.status, perime.body.code]).toEqual([400, 'SLEEP_CONSENT_VERSION_STALE']);
    expect(accord.body.data).toEqual({ consentedAt: NOW.toISOString(), consentVersion: SLEEP_CONSENT_VERSION, currentVersion: SLEEP_CONSENT_VERSION });
    expect(retrait.status).toBe(200);
    expect(retrait.body.data).toEqual({ consentedAt: null, consentVersion: null, currentVersion: SLEEP_CONSENT_VERSION });
    expect(app.emissions).toContainEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.SLEEP_CLEARED, payload: { userId: MOI } });
    expect(tous.body.data).toEqual({ items: [] });
    expect(apres.status).toBe(403);
  });

  it('sous 15 ans déclarés, l\'accord est refusé (403 SLEEP_CONSENT_MINOR)', async () => {
    const app = avecDoubles(await appli({ liens: [lien('CLOSE', 'CLOSE')], personnes: { [MOI]: { birthDate: new Date(Date.UTC(NOW.getUTCFullYear() - 14, 0, 1)) } } }), { consenti: false });
    const refus = await app.call('PUT', '/api/v1/me/device/sleep/settings', { consented: true, version: SLEEP_CONSENT_VERSION }, MOI);
    await app.close();
    expect([refus.status, refus.body.code]).toEqual([403, 'SLEEP_CONSENT_MINOR']);
    expect(app.users.get(MOI)?.sleepSharingConsentedAt ?? null).toBeNull();
  });

  it('au Proche comme au Sang, rien n\'est partagé sans accord stocké ; l\'accord se donne puis se retire, sans verrou', async () => {
    const app = avecDoubles(await appli({ liens: [lien('BLOOD', 'BLOOD')] }));
    const avant = await app.call('GET', `/api/v1/relations/${AUTRE}/sleep/settings`, undefined, MOI);
    const ouvert = await app.call('PUT', `/api/v1/relations/${AUTRE}/sleep/settings`, { shared: true }, MOI);
    await app.call('POST', '/api/v1/me/device/sleep', rapport('asleep'), MOI);
    const ferme = await app.call('PUT', `/api/v1/relations/${AUTRE}/sleep/settings`, { shared: false }, MOI);
    await app.close();
    expect(avant.body.data).toMatchObject({ userId: AUTRE, shared: false, lockedByLevel: false });
    expect(ouvert.body.data).toMatchObject({ userId: AUTRE, shared: true });
    expect([ferme.status, ferme.body.data.shared]).toEqual([200, false]);
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).toMatchObject({ sleepShared: false });
    expect(app.emissions.map((e) => e.event)).toEqual([SERVER_EVENTS.SLEEP_UPDATED, SERVER_EVENTS.SLEEP_CLEARED]);
  });
});
