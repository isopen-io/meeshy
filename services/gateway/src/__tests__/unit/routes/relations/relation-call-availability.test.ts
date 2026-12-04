/**
 * « DISPO POUR UN APPEL » par REST (#18743, TEL-07) — la pose (durée FERMÉE et fuseau), l'extinction, la
 * relecture de mon statut, le rattrapage et l'exclusion par personne. Chaque réponse traverse le VRAI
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

const pushes: Array<{ readonly userId: string; readonly payload: { readonly title: string; readonly data: Record<string, string> } }> = [];
jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({ sendToUser: async (options: never) => { pushes.push(options); return [{ success: true }]; } }),
}));

import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { relationsRoutes } from '../../../../routes/relations';
import callAvailabilityMeRoutes from '../../../../routes/me/call-availability';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, buildBringApp, lien, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const appli = (options: BringAppOptions = { liens: [lien('FRIEND', 'FRIEND')] }): Promise<BringTestApp> =>
  buildBringApp(async (a) => {
    await a.register(relationsRoutes, { prefix: '/api/v1/relations' });
    await a.register(callAvailabilityMeRoutes, { prefix: '/api/v1/me' });
  }, options);

function avecDoubles(app: BringTestApp) {
  app.prisma.userSession = { findMany: jest.fn(async () => []) };
  app.prisma.conversation = { findMany: jest.fn(async () => []) };
  const egal = (value: unknown, condition: unknown) =>
    condition !== null && typeof condition === 'object' && 'in' in condition ? (condition as { in: unknown[] }).in.includes(value) : value === condition;
  app.prisma.relationFeatureSetting.findMany = jest.fn(async (args: { where: Record<string, unknown> }) =>
    [...app.reglages.values()].filter((row) => Object.entries(args.where).every(([colonne, condition]) => egal(row[colonne], condition))));
  return app;
}

const minute = (ms: number) => new Date(Math.floor(ms / 60_000) * 60_000).toISOString();
const minuteSup = (ms: number) => new Date(Math.ceil(ms / 60_000) * 60_000).toISOString();
const ETAT = { userId: MOI, since: minute(NOW.getTime()), until: minuteSup(NOW.getTime() + 60 * 60_000) };
const POSE = { until: 'hour', timezone: 'Europe/Paris' };

beforeEach(() => { cache.clear(); verrou.pris = false; pushes.length = 0; freezeClock(NOW); });
afterEach(() => thawClock());

describe('la pose', () => {
  it('une durée hors de la liste, une heure libre, un texte, un fuseau inconnu : 400, rien n’est servi', async () => {
    const app = avecDoubles(await appli());
    const statuts = await Promise.all([
      app.call('PUT', '/api/v1/me/call-availability', { until: 'tomorrow', timezone: 'Europe/Paris' }, MOI),
      app.call('PUT', '/api/v1/me/call-availability', { until: '2026-12-04T22:00:00Z', timezone: 'Europe/Paris' }, MOI),
      app.call('PUT', '/api/v1/me/call-availability', { ...POSE, note: 'appelle-moi' }, MOI),
      app.call('PUT', '/api/v1/me/call-availability', { until: 'hour', timezone: 'Mars/Olympus' }, MOI),
    ]);
    await app.close();
    expect(statuts.map((s) => s.status)).toEqual([400, 400, 400, 400]);
    expect(app.emissions).toEqual([]);
  });

  it('à l’Ami : l’événement, le rattrapage, un push ; l’accusé dit la fin et à combien ; je relis mon statut', async () => {
    const app = avecDoubles(await appli());
    const ack = await app.call('PUT', '/api/v1/me/call-availability', POSE, MOI);
    const encore = await app.call('PUT', '/api/v1/me/call-availability', POSE, MOI);
    const tous = await app.call('GET', '/api/v1/relations/call-availability', undefined, AUTRE);
    const mien = await app.call('GET', '/api/v1/me/call-availability', undefined, MOI);
    await app.close();
    expect(ack.body).toEqual({ success: true, data: { recorded: true, since: ETAT.since, availableUntil: ETAT.until, servedCount: 1 } });
    expect(encore.body.data).toEqual({ recorded: false, since: ETAT.since, availableUntil: ETAT.until, servedCount: 1 });
    expect(tous.body.data).toEqual({ items: [ETAT] });
    expect(mien.body).toEqual({ success: true, data: { available: true, since: ETAT.since, availableUntil: ETAT.until } });
    expect(app.emissions[0]).toEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, payload: { userId: MOI, state: ETAT } });
    expect(pushes.map((p) => [p.userId, p.payload.data.type])).toEqual([[AUTRE, 'call_availability']]);
  });

  it('à une Connaissance : rien', async () => {
    const app = avecDoubles(await appli({ liens: [lien('ACQUAINTANCE', 'ACQUAINTANCE')] }));
    const ack = await app.call('PUT', '/api/v1/me/call-availability', POSE, MOI);
    const tous = await app.call('GET', '/api/v1/relations/call-availability', undefined, AUTRE);
    await app.close();
    expect(ack.body.data.servedCount).toBe(0);
    expect(tous.body.data).toEqual({ items: [] });
    expect(app.emissions).toEqual([]);
    expect(pushes).toEqual([]);
  });

  it('l’extinction efface chez l’Ami et remplace la bannière ; rien à éteindre ensuite ; mon statut est vide', async () => {
    const app = avecDoubles(await appli());
    await app.call('PUT', '/api/v1/me/call-availability', POSE, MOI);
    const fin = await app.call('DELETE', '/api/v1/me/call-availability', undefined, MOI);
    const encore = await app.call('DELETE', '/api/v1/me/call-availability', undefined, MOI);
    const mien = await app.call('GET', '/api/v1/me/call-availability', undefined, MOI);
    await app.close();
    expect(fin.body).toEqual({ success: true, data: { cleared: true } });
    expect(encore.body).toEqual({ success: true, data: { cleared: false } });
    expect(mien.body.data).toEqual({ available: false, since: null, availableUntil: null });
    expect(app.emissions.at(-1)).toEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.CALL_AVAILABILITY_CLEARED, payload: { userId: MOI, reason: 'ended' } });
    expect(pushes.map((p) => p.payload.data.type)).toEqual(['call_availability', 'call_availability_ended']);
  });

  it('un verrou resté pris : 503 CALL_AVAILABILITY_BUSY', async () => {
    const app = avecDoubles(await appli());
    verrou.pris = true;
    const pose = await app.call('PUT', '/api/v1/me/call-availability', POSE, MOI);
    await app.close();
    expect([pose.status, pose.body.code]).toEqual([503, 'CALL_AVAILABILITY_BUSY']);
  });
});

describe('l’exclusion par personne', () => {
  it('servi par défaut à l’Ami ; l’exclure retire le statut (withdrawn) ; le rétablir efface l’exclusion', async () => {
    const app = avecDoubles(await appli());
    const avant = await app.call('GET', `/api/v1/relations/${AUTRE}/call-availability/settings`, undefined, MOI);
    await app.call('PUT', '/api/v1/me/call-availability', POSE, MOI);
    const ferme = await app.call('PUT', `/api/v1/relations/${AUTRE}/call-availability/settings`, { shared: false }, MOI);
    const tous = await app.call('GET', '/api/v1/relations/call-availability', undefined, AUTRE);
    const rouvre = await app.call('PUT', `/api/v1/relations/${AUTRE}/call-availability/settings`, { shared: true }, MOI);
    await app.close();
    expect(avant.body.data).toEqual({ userId: AUTRE, shared: true });
    expect([ferme.status, ferme.body.data]).toEqual([200, { userId: AUTRE, shared: false }]);
    expect(tous.body.data).toEqual({ items: [] });
    expect(app.emissions.map((e) => e.event)).toContain(SERVER_EVENTS.CALL_AVAILABILITY_CLEARED);
    expect(app.emissions.find((e) => e.event === SERVER_EVENTS.CALL_AVAILABILITY_CLEARED)?.payload).toEqual({ userId: MOI, reason: 'withdrawn' });
    expect(rouvre.body.data).toEqual({ userId: AUTRE, shared: true });
    expect(app.reglages.get(`${MOI}:${AUTRE}`)).toMatchObject({ callAvailabilityShared: null });
  });

  it('un corps illisible : 400', async () => {
    const app = avecDoubles(await appli());
    const r = await app.call('PUT', `/api/v1/relations/${AUTRE}/call-availability/settings`, { shared: 'non' }, MOI);
    await app.close();
    expect(r.status).toBe(400);
  });
});

describe('le lien qui baisse', () => {
  it('l’Ami qui me redescend en Connaissance perd mon statut (withdrawn) et sa bannière', async () => {
    const app = avecDoubles(await appli());
    app.prisma.pairInteractionDay = { findMany: jest.fn(async () => []) };
    await app.call('PUT', '/api/v1/me/call-availability', POSE, MOI);
    const baisse = await app.call('POST', `/api/v1/relations/${MOI}/level`, { level: 'ACQUAINTANCE' }, AUTRE);
    const tous = await app.call('GET', '/api/v1/relations/call-availability', undefined, AUTRE);
    await app.close();
    expect(baisse.status).toBe(200);
    expect(app.emissions).toContainEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.CALL_AVAILABILITY_CLEARED, payload: { userId: MOI, reason: 'withdrawn' } });
    expect(pushes.map((p) => p.payload.data.type)).toEqual(['call_availability', 'call_availability_ended']);
    expect(tous.body.data).toEqual({ items: [] });
  });
});
