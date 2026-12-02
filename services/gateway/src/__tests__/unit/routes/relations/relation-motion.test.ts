/**
 * LE MODE DE DÉPLACEMENT par REST (#18742, TEL-06 ; ACT-02 #18754) — le rapport de l'appareil, la
 * coupure globale, le rattrapage et le réglage par personne. Chaque réponse traverse le VRAI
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
    getStrict: async (key: string) => cache.get(key) ?? null,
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

import { BLOOD_BUNDLE_VERSION } from '@meeshy/shared/utils/blood-bundle';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { relationsRoutes } from '../../../../routes/relations';
import deviceMotionMeRoutes from '../../../../routes/me/device-motion';
import { storeMotion } from '../../../../services/motion/motionStore';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, buildBringApp, lien, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const memoire = {
  get: async (key: string) => cache.get(key) ?? null,
  set: async (key: string, value: string) => { cache.set(key, value); },
  del: async (key: string) => { cache.delete(key); },
  setnx: async () => true,
};

const DEBUT = new Date(NOW.getTime() - 12 * 60_000 - 13_000);
const accord = { ownerId: MOI, otherId: AUTRE, bringBlockedAt: null, motionShared: true };
const pacte = { ownerId: MOI, otherId: AUTRE, bringBlockedAt: null, bloodBundleAcceptedAt: new Date('2026-11-30T00:00:00.000Z'), bloodBundleVersion: BLOOD_BUNDLE_VERSION };

const appli = (options: BringAppOptions = { liens: [lien('BLOOD', 'BLOOD')], reglages: [accord] }): Promise<BringTestApp> =>
  buildBringApp(async (a) => {
    await a.register(relationsRoutes, { prefix: '/api/v1/relations' });
    await a.register(deviceMotionMeRoutes, { prefix: '/api/v1/me' });
  }, options);

function avecDoubles(app: BringTestApp) {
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
  return app;
}

const enVoiture = (servedTo: readonly string[] = [AUTRE]) =>
  storeMotion(memoire, MOI, { mode: 'automotive', since: DEBUT.toISOString(), reportedAt: NOW.toISOString(), servedTo }, NOW.getTime());

const floorMinute = (date: Date) => new Date(Math.floor(date.getTime() / 60_000) * 60_000).toISOString();
const expire = (minutes: number) => new Date(Math.ceil(NOW.getTime() / 60_000) * 60_000 + minutes * 60_000).toISOString();
const rapport = (mode: string, since: Date = DEBUT) => ({ mode, since: since.toISOString() });

beforeEach(() => { cache.clear(); freezeClock(NOW); });
afterEach(() => thawClock());

describe('le rattrapage', () => {
  it('le Sang lit le mode champ par champ : mode, début à la minute, expiration à 30 min, rien d\'autre', async () => {
    const app = avecDoubles(await appli());
    await enVoiture();
    const tous = await app.call('GET', '/api/v1/relations/motion', undefined, AUTRE);
    await app.close();
    expect(tous.body.data).toEqual({ items: [{ userId: MOI, mode: 'automotive', since: floorMinute(DEBUT), expiresAt: expire(30) }] });
  });

  it('un Proche ne lit rien, même avec un accord stocké', async () => {
    const app = avecDoubles(await appli({ liens: [lien('CLOSE', 'CLOSE')], reglages: [accord] }));
    await enVoiture();
    const tous = await app.call('GET', '/api/v1/relations/motion', undefined, AUTRE);
    await app.close();
    expect(tous.body.data).toEqual({ items: [] });
  });

  it('un Sang sans accord stocké ni pacte courant ne lit rien (C5 : aucun consentement présumé)', async () => {
    const app = avecDoubles(await appli({ liens: [lien('BLOOD', 'BLOOD')] }));
    await enVoiture();
    const tous = await app.call('GET', '/api/v1/relations/motion', undefined, AUTRE);
    await app.close();
    expect(tous.body.data).toEqual({ items: [] });
  });
});

describe('le rapport de l\'appareil', () => {
  it('un mode inconnu, un champ de plus, un début trop vieux ou dans le futur : 400', async () => {
    const app = avecDoubles(await appli());
    const inconnu = await app.call('POST', '/api/v1/me/device/motion', rapport('running'), MOI);
    const extra = await app.call('POST', '/api/v1/me/device/motion', { ...rapport('walking'), confidence: 'high' }, MOI);
    const vieux = await app.call('POST', '/api/v1/me/device/motion', rapport('walking', new Date(NOW.getTime() - 25 * 3600_000)), MOI);
    const futur = await app.call('POST', '/api/v1/me/device/motion', rapport('walking', new Date(NOW.getTime() + 30 * 60_000)), MOI);
    await app.close();
    expect(inconnu.status).toBe(400);
    expect(extra.status).toBe(400);
    expect([vieux.status, vieux.body.code]).toEqual([400, 'MOTION_REPORT_TOO_OLD']);
    expect([futur.status, futur.body.code]).toEqual([400, 'MOTION_REPORT_IN_FUTURE']);
  });

  it('un appareil qui n\'est pas le téléphone suivi : 200, rien de rangé ni d\'émis', async () => {
    const app = avecDoubles(await appli());
    const ack = await app.call('POST', '/api/v1/me/device/motion', rapport('cycling'), MOI);
    await app.close();
    expect(ack.body).toEqual({ success: true, data: { recorded: false } });
    expect(app.emissions).toEqual([]);
  });
});

describe('les réglages', () => {
  it('couper pour tous efface le mode chez le Sang, ne sert plus rien, et se rouvre', async () => {
    const app = avecDoubles(await appli());
    await enVoiture();
    const lu = await app.call('GET', '/api/v1/me/device/motion/settings', undefined, MOI);
    const coupe = await app.call('PUT', '/api/v1/me/device/motion/settings', { sharingEnabled: false }, MOI);
    const tous = await app.call('GET', '/api/v1/relations/motion', undefined, AUTRE);
    const rouvre = await app.call('PUT', '/api/v1/me/device/motion/settings', { sharingEnabled: true }, MOI);
    await app.close();
    expect(lu.body.data).toEqual({ sharingEnabled: true });
    expect(coupe.body.data).toEqual({ sharingEnabled: false });
    expect(app.emissions).toContainEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.MOTION_CLEARED, payload: { userId: MOI } });
    expect(tous.body.data).toEqual({ items: [] });
    expect(rouvre.body.data).toEqual({ sharingEnabled: true });
    expect(app.users.get(MOI)?.motionSharingDisabledAt ?? null).toBeNull();
  });

  it('un réglage illisible : 400', async () => {
    const app = avecDoubles(await appli());
    const global = await app.call('PUT', '/api/v1/me/device/motion/settings', { sharingEnabled: 'non' }, MOI);
    const personne = await app.call('PUT', `/api/v1/relations/${AUTRE}/motion/settings`, { shared: true, mode: 'walking' }, MOI);
    await app.close();
    expect(global.status).toBe(400);
    expect(personne.status).toBe(400);
  });

  it('un retrait par personne (Sang non verrouillé) efface le mode chez ce Sang', async () => {
    const app = avecDoubles(await appli());
    await enVoiture();
    const avant = await app.call('GET', `/api/v1/relations/${AUTRE}/motion/settings`, undefined, MOI);
    const retrait = await app.call('PUT', `/api/v1/relations/${AUTRE}/motion/settings`, { shared: false }, MOI);
    await app.close();
    expect(avant.body.data).toMatchObject({ userId: AUTRE, shared: true, lockedByLevel: false });
    expect(retrait.body.data).toMatchObject({ userId: AUTRE, shared: false });
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).toMatchObject({ motionShared: false });
    expect(app.emissions).toContainEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.MOTION_CLEARED, payload: { userId: MOI } });
  });

  it('entre Sangs, même après mon accord au pacte, le mode reste fermé sans accord stocké, et le retrait par personne s\'écrit (200, jamais 409)', async () => {
    const app = avecDoubles(await appli({ liens: [lien('BLOOD', 'BLOOD')], reglages: [pacte] }));
    await enVoiture([]);
    const lu = await app.call('GET', `/api/v1/relations/${AUTRE}/motion/settings`, undefined, MOI);
    const tous = await app.call('GET', '/api/v1/relations/motion', undefined, AUTRE);
    const ouvert = await app.call('PUT', `/api/v1/relations/${AUTRE}/motion/settings`, { shared: true }, MOI);
    const retrait = await app.call('PUT', `/api/v1/relations/${AUTRE}/motion/settings`, { shared: false }, MOI);
    await app.close();
    expect(lu.body.data).toMatchObject({ userId: AUTRE, shared: false, lockedByLevel: false, bloodBundleAccepted: true });
    expect(tous.body.data).toEqual({ items: [] });
    expect(ouvert.body.data).toMatchObject({ userId: AUTRE, shared: true, lockedByLevel: false });
    expect([retrait.status, retrait.body.data.shared, retrait.body.data.lockedByLevel]).toEqual([200, false, false]);
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).toMatchObject({ motionShared: false });
  });

  it('une personne inconnue : 404', async () => {
    const app = avecDoubles(await appli());
    const inconnue = await app.call('PUT', '/api/v1/relations/0123456789abcdef01234567/motion/settings', { shared: true }, MOI);
    await app.close();
    expect(inconnue.status).toBe(404);
  });
});
