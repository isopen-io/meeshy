/**
 * MES RÉGLAGES DE PARTAGE, EN UNE RÉPONSE (#26646) — `GET /me/device/settings?domains=…`.
 *
 * Chaque bloc est le `data` exact de sa route, sous son compteur ; un bloc en panne est absent.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => {
  const logger = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
  return { enhancedLogger: { ...logger, child: () => logger } };
});
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mockCache = new Map<string, string>();
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({
    get: async (key: string) => mockCache.get(key) ?? null,
    getStrict: async (key: string) => mockCache.get(key) ?? null,
    set: async (key: string, value: string) => { mockCache.set(key, value); },
    setnx: async (key: string, value: string) => {
      if (mockCache.has(key)) return false;
      mockCache.set(key, value);
      return true;
    },
    del: async (key: string) => { mockCache.delete(key); },
    keys: async () => [...mockCache.keys()],
    addMember: async () => undefined,
    removeMember: async () => undefined,
    members: async () => [],
  }),
}));
jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({ sendToUser: async () => [{ success: true }] }),
}));

import { DEVICE_SETTINGS_DOMAINS, type DeviceSettingsDomain } from '@meeshy/shared/types/grouped-settings';
import meRoutesOfDeviceSettings from '../../../../routes/me/device-settings';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, lien, type BringTestApp } from '../../../helpers/bring-app';
import { EVERY_SHARE, ME, buildSharedStatesApp, shareEveryState, type SharedStatesOptions } from '../../../helpers/shared-states-app';

const UNIT_PATHS: Readonly<Record<DeviceSettingsDomain, string>> = {
  activity: '/device/activity/settings',
  battery: '/device/battery/settings',
  call: '/device/call/settings',
  'call-availability': '/call-availability',
  fall: '/health/fall/settings',
  motion: '/device/motion/settings',
  reachability: '/device/reachability/settings',
  sleep: '/device/sleep/settings',
  sos: '/sos/settings',
  'time-zone': '/device/time-zone/settings',
  unwell: '/health/unwell/settings',
  wellness: '/wellness/settings',
};

const build = (options: SharedStatesOptions = {}): Promise<BringTestApp> =>
  buildSharedStatesApp({ liens: [lien('BLOOD', 'BLOOD')], reglages: [EVERY_SHARE], ...options, extra: async (fastify) => { await fastify.register(meRoutesOfDeviceSettings, { prefix: ME }); } });

const grouped = async (app: BringTestApp, query = '') => {
  const res = await app.call('GET', `${ME}/device/settings${query}`, undefined, MOI);
  return { status: res.status, domains: res.body.data?.domains };
};
const oneByOne = async (app: BringTestApp) => {
  const entries: Array<readonly [string, unknown]> = [];
  for (const domain of DEVICE_SETTINGS_DOMAINS) entries.push([domain, (await app.call('GET', `${ME}${UNIT_PATHS[domain]}`, undefined, MOI)).body.data]);
  return Object.fromEntries(entries);
};

beforeEach(() => { mockCache.clear(); freezeClock(NOW); });
afterEach(() => thawClock());

describe('GET /me/device/settings', () => {
  it('rend, domaine par domaine, exactement le `data` de chaque route', async () => {
    const app = await build();
    await shareEveryState(app);
    await app.call('PUT', `${ME}/device/battery/settings`, { sharingEnabled: false }, MOI);
    await app.call('PUT', `${ME}/wellness/settings`, { delayHours: 24 }, MOI);
    const ensemble = await grouped(app);
    const separes = await oneByOne(app);
    await app.close();
    expect(ensemble.status).toBe(200);
    expect(ensemble.domains).toEqual(separes);
    expect(ensemble.domains.battery).toEqual({ sharingEnabled: false });
    expect(ensemble.domains.sleep.consentedAt).toEqual(expect.any(String));
    expect(ensemble.domains['call-availability'].available).toBe(true);
  });

  it('un compte qui n’a rien réglé lit les mêmes défauts que par les routes', async () => {
    const app = await build({ consented: false, reglages: [], liens: [] });
    const ensemble = await grouped(app);
    const separes = await oneByOne(app);
    await app.close();
    expect(ensemble.domains).toEqual(separes);
  });

  it('ne lit que MES réglages', async () => {
    const app = await build();
    app.users.get(AUTRE)!.batterySharingDisabledAt = NOW;
    const { domains } = await grouped(app, '?domains=battery');
    await app.close();
    expect(domains).toEqual({ battery: { sharingEnabled: true } });
  });

  it('ne rend que les domaines demandés, et ignore un nom inconnu — la position du Sang se lit par personne', async () => {
    const app = await build();
    const deux = await grouped(app, '?domains=sleep,motion,blood-location');
    await app.close();
    expect(Object.keys(deux.domains).sort()).toEqual(['motion', 'sleep']);
  });

  it('un domaine en panne est ABSENT, et les autres sont servis', async () => {
    const app = await build();
    const findUnique = app.prisma.user.findUnique;
    app.prisma.user.findUnique = jest.fn(async (args: { select?: Record<string, unknown> }) => {
      if (args.select !== undefined && 'sleepSharingConsentedAt' in args.select) throw new Error('lecture en panne');
      return findUnique(args);
    });
    const ensemble = await grouped(app, '?domains=sleep,battery');
    const seul = await app.call('GET', `${ME}${UNIT_PATHS.sleep}`, undefined, MOI);
    await app.close();
    expect(seul.status).toBe(500);
    expect(ensemble).toEqual({ status: 200, domains: { battery: { sharingEnabled: true } } });
  });

  it('un domaine dont le quota est épuisé est ABSENT : une seule réserve pour la route et la réponse groupée', async () => {
    const app = await build();
    await Promise.all(Array.from({ length: 30 }, () => app.call('GET', `${ME}${UNIT_PATHS.sleep}`, undefined, MOI)));
    const seul = await app.call('GET', `${ME}${UNIT_PATHS.sleep}`, undefined, MOI);
    const ensemble = await grouped(app, '?domains=sleep,battery');
    await app.close();
    expect(seul.status).toBe(429);
    expect(Object.keys(ensemble.domains)).toEqual(['battery']);
  });
});
