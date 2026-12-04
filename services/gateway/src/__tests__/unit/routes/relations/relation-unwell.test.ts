/**
 * « JE NE ME SENS PAS BIEN » par REST (#18749, SAN-02) — la déclaration, « ça va mieux », l'accord
 * explicite propre au malaise et son retrait, le rattrapage et l'exclusion par personne. Chaque réponse
 * traverse le VRAI sérialiseur : un champ servi est un champ déclaré, et rien d'autre ne sort.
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

const pushes: Array<{ readonly userId: string; readonly payload: { readonly title: string; readonly data: Record<string, string> } }> = [];
jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({ sendToUser: async (options: never) => { pushes.push(options); return [{ success: true }]; } }),
}));

import { UNWELL_CONSENT_VERSION } from '@meeshy/shared/types/unwell';
import { FALL_CONSENT_VERSION } from '@meeshy/shared/types/fall-detection';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { relationsRoutes } from '../../../../routes/relations';
import healthUnwellMeRoutes from '../../../../routes/me/health-unwell';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, buildBringApp, lien, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const appli = (options: BringAppOptions = { liens: [lien('BLOOD', 'BLOOD')] }): Promise<BringTestApp> =>
  buildBringApp(async (a) => {
    await a.register(relationsRoutes, { prefix: '/api/v1/relations' });
    await a.register(healthUnwellMeRoutes, { prefix: '/api/v1/me' });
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
  if (options.consenti !== false) Object.assign(app.users.get(MOI)!, { unwellAlertConsentedAt: new Date('2026-11-01T00:00:00.000Z'), unwellAlertConsentVersion: UNWELL_CONSENT_VERSION });
  return app;
}

const minute = (ms: number) => new Date(Math.floor(ms / 60_000) * 60_000).toISOString();
const ETAT = { userId: MOI, since: minute(NOW.getTime()), expiresAt: new Date(Math.ceil((NOW.getTime() + 720 * 60_000) / 60_000) * 60_000).toISOString() };

beforeEach(() => { cache.clear(); verrou.pris = false; pushes.length = 0; freezeClock(NOW); });
afterEach(() => thawClock());

describe('la déclaration', () => {
  it('sans accord propre au malaise — même avec celui de la chute : 403 UNWELL_CONSENT_REQUIRED, rien n\'est servi ni poussé', async () => {
    const app = avecDoubles(await appli(), { consenti: false });
    Object.assign(app.users.get(MOI)!, { fallAlertConsentedAt: new Date('2026-11-01T00:00:00.000Z'), fallAlertConsentVersion: FALL_CONSENT_VERSION });
    const refus = await app.call('POST', '/api/v1/me/health/unwell', { state: 'unwell' }, MOI);
    const tous = await app.call('GET', '/api/v1/relations/unwell', undefined, AUTRE);
    await app.close();
    expect([refus.status, refus.body.code]).toEqual([403, 'UNWELL_CONSENT_REQUIRED']);
    expect(tous.body.data).toEqual({ items: [] });
    expect(pushes).toEqual([]);
  });

  it('un état autre que « unwell », un texte libre, un symptôme : 400', async () => {
    const app = avecDoubles(await appli());
    const autre = await app.call('POST', '/api/v1/me/health/unwell', { state: 'sick' }, MOI);
    const texte = await app.call('POST', '/api/v1/me/health/unwell', { state: 'unwell', note: 'migraine' }, MOI);
    await app.close();
    expect(autre.status).toBe(400);
    expect(texte.status).toBe(400);
    expect(app.emissions).toEqual([]);
  });

  it('avec accord : le Sang est servi par défaut (événement, rattrapage, push neutre) ; l\'accusé dit à combien', async () => {
    const app = avecDoubles(await appli());
    const ack = await app.call('POST', '/api/v1/me/health/unwell', { state: 'unwell' }, MOI);
    const encore = await app.call('POST', '/api/v1/me/health/unwell', { state: 'unwell' }, MOI);
    const tous = await app.call('GET', '/api/v1/relations/unwell', undefined, AUTRE);
    await app.close();
    expect(ack.body).toEqual({ success: true, data: { recorded: true, since: ETAT.since, expiresAt: ETAT.expiresAt, servedCount: 1 } });
    expect(encore.body.data).toEqual({ recorded: false, since: ETAT.since, expiresAt: ETAT.expiresAt, servedCount: 1 });
    expect(tous.body.data).toEqual({ items: [ETAT] });
    expect(app.emissions).toEqual([{ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.UNWELL_DECLARED, payload: { userId: MOI, state: ETAT } }]);
    expect(pushes.map((p) => [p.userId, p.payload.data.type])).toEqual([[AUTRE, 'circle_signal']]);
    expect(JSON.stringify(pushes)).not.toMatch(/unwell|malaise|sant|health/i);
  });

  it('« ça va mieux » efface chez le Sang et lève la bannière ; rien à effacer ensuite', async () => {
    const app = avecDoubles(await appli());
    await app.call('POST', '/api/v1/me/health/unwell', { state: 'unwell' }, MOI);
    const mieux = await app.call('DELETE', '/api/v1/me/health/unwell', undefined, MOI);
    const encore = await app.call('DELETE', '/api/v1/me/health/unwell', undefined, MOI);
    await app.close();
    expect(mieux.body).toEqual({ success: true, data: { cleared: true } });
    expect(encore.body).toEqual({ success: true, data: { cleared: false } });
    expect(app.emissions.at(-1)).toEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.UNWELL_CLEARED, payload: { userId: MOI, reason: 'better' } });
    expect(pushes.map((p) => p.payload.data.type)).toEqual(['circle_signal', 'circle_signal_cleared']);
  });
});

describe('l\'accord et les réglages', () => {
  it('rien par défaut ; l\'accord se donne sur la version courante, puis se retire (200) en effaçant l\'état chez tous', async () => {
    const app = avecDoubles(await appli(), { consenti: false });
    const avant = await app.call('GET', '/api/v1/me/health/unwell/settings', undefined, MOI);
    const perime = await app.call('PUT', '/api/v1/me/health/unwell/settings', { consented: true, version: '2000-01-01' }, MOI);
    const accord = await app.call('PUT', '/api/v1/me/health/unwell/settings', { consented: true, version: UNWELL_CONSENT_VERSION }, MOI);
    await app.call('POST', '/api/v1/me/health/unwell', { state: 'unwell' }, MOI);
    const retrait = await app.call('PUT', '/api/v1/me/health/unwell/settings', { consented: false }, MOI);
    const tous = await app.call('GET', '/api/v1/relations/unwell', undefined, AUTRE);
    const apres = await app.call('POST', '/api/v1/me/health/unwell', { state: 'unwell' }, MOI);
    await app.close();
    expect(avant.body.data).toEqual({ consentedAt: null, consentVersion: null, currentVersion: UNWELL_CONSENT_VERSION });
    expect([perime.status, perime.body.code]).toEqual([400, 'UNWELL_CONSENT_VERSION_STALE']);
    expect(accord.body.data).toEqual({ consentedAt: NOW.toISOString(), consentVersion: UNWELL_CONSENT_VERSION, currentVersion: UNWELL_CONSENT_VERSION });
    expect(retrait.status).toBe(200);
    expect(retrait.body.data).toEqual({ consentedAt: null, consentVersion: null, currentVersion: UNWELL_CONSENT_VERSION });
    expect(app.emissions).toContainEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.UNWELL_CLEARED, payload: { userId: MOI, reason: 'withdrawn' } });
    expect(tous.body.data).toEqual({ items: [] });
    expect([apres.status, apres.body.code]).toEqual([403, 'UNWELL_CONSENT_REQUIRED']);
  });

  it('sous 15 ans déclarés, l\'accord est refusé (403 UNWELL_CONSENT_MINOR)', async () => {
    const app = avecDoubles(await appli({ liens: [lien('BLOOD', 'BLOOD')], personnes: { [MOI]: { birthDate: new Date(Date.UTC(NOW.getUTCFullYear() - 14, 0, 1)) } } }), { consenti: false });
    const refus = await app.call('PUT', '/api/v1/me/health/unwell/settings', { consented: true, version: UNWELL_CONSENT_VERSION }, MOI);
    await app.close();
    expect([refus.status, refus.body.code]).toEqual([403, 'UNWELL_CONSENT_MINOR']);
    expect(app.users.get(MOI)?.unwellAlertConsentedAt ?? null).toBeNull();
  });

  it('au Sang, servi par défaut et excluable (200, sans verrou) : l\'exclu perd l\'état ; au Proche, rien', async () => {
    const app = avecDoubles(await appli());
    const avant = await app.call('GET', `/api/v1/relations/${AUTRE}/unwell/settings`, undefined, MOI);
    await app.call('POST', '/api/v1/me/health/unwell', { state: 'unwell' }, MOI);
    const ferme = await app.call('PUT', `/api/v1/relations/${AUTRE}/unwell/settings`, { shared: false }, MOI);
    await app.close();
    expect(avant.body.data).toMatchObject({ userId: AUTRE, shared: true, lockedByLevel: false });
    expect([ferme.status, ferme.body.data.shared]).toEqual([200, false]);
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).toMatchObject({ unwellShared: false });
    expect(app.emissions.map((e) => e.event)).toEqual([SERVER_EVENTS.UNWELL_DECLARED, SERVER_EVENTS.UNWELL_CLEARED]);
    const proche = avecDoubles(await appli({ liens: [lien('CLOSE', 'CLOSE')] }));
    const lu = await proche.call('GET', `/api/v1/relations/${AUTRE}/unwell/settings`, undefined, MOI);
    await proche.close();
    expect(lu.body.data).toMatchObject({ shared: false });
  });

  it('exclure quand le verrou de l\'émetteur reste pris : l\'exclusion est écrite, 503 UNWELL_BUSY pour rejouer l\'effacement (audit #18750)', async () => {
    const app = avecDoubles(await appli());
    await app.call('POST', '/api/v1/me/health/unwell', { state: 'unwell' }, MOI);
    verrou.pris = true;
    const ferme = await app.call('PUT', `/api/v1/relations/${AUTRE}/unwell/settings`, { shared: false }, MOI);
    await app.close();
    expect([ferme.status, ferme.body.code]).toEqual([503, 'UNWELL_BUSY']);
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).toMatchObject({ unwellShared: false });
  });
});
