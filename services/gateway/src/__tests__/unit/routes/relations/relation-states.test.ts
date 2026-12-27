/**
 * LES ÉTATS DE MES PROCHES EN UNE RÉPONSE (#26659) — `GET /relations/states?kinds=…`.
 *
 * La propriété gardée : aucun état ne sort par la réponse groupée qui ne sortirait pas par sa route, et
 * ce que la route écrit en lisant (le registre des lecteurs servis) s'écrit aussi. Chaque bloc est donc
 * comparé à la route unitaire, dans les mêmes conditions de lien, d'accord et de blocage.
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
const mockSets = new Map<string, Set<string>>();
const mockBroken = { key: '' };
jest.mock('../../../../services/CacheStore', () => {
  const read = async (key: string) => {
    if (mockBroken.key !== '' && key.includes(mockBroken.key) && !key.includes('lock')) throw new Error('cache en panne');
    return mockCache.get(key) ?? null;
  };
  return {
    getCacheStore: () => ({
      get: read,
      getStrict: read,
      set: async (key: string, value: string) => { mockCache.set(key, value); },
      setnx: async (key: string, value: string) => {
        if (mockCache.has(key)) return false;
        mockCache.set(key, value);
        return true;
      },
      del: async (key: string) => { mockCache.delete(key); },
      keys: async () => [...mockCache.keys()],
      addMember: async (key: string, member: string) => { mockSets.set(key, new Set([...(mockSets.get(key) ?? []), member])); },
      removeMember: async (key: string, member: string) => { mockSets.get(key)?.delete(member); },
      members: async (key: string) => [...(mockSets.get(key) ?? [])],
    }),
  };
});
jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({ sendToUser: async () => [{ success: true }] }),
}));

import { RELATION_STATE_KINDS, type RelationStateKind } from '@meeshy/shared/types/relation-states';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { storeMotion } from '../../../../services/motion/motionStore';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, lien, type BringTestApp } from '../../../helpers/bring-app';
import { EVERY_SHARE, ME, RELATIONS, buildSharedStatesApp, shareEveryState, type SharedStatesOptions } from '../../../helpers/shared-states-app';

type States = Partial<Record<RelationStateKind, { items: Array<{ userId: string }> }>>;

const SANG: SharedStatesOptions = { liens: [lien('BLOOD', 'BLOOD')], reglages: [EVERY_SHARE] };

const memory = {
  get: async (key: string) => mockCache.get(key) ?? null,
  set: async (key: string, value: string) => { mockCache.set(key, value); },
  del: async (key: string) => { mockCache.delete(key); },
  setnx: async () => true,
};
const drives = (servedTo: readonly string[]) =>
  storeMotion(memory, MOI, { mode: 'automotive', since: NOW.toISOString(), reportedAt: NOW.toISOString(), servedTo }, NOW.getTime());

const grouped = async (app: BringTestApp, query = '', as = AUTRE): Promise<{ status: number; states: States }> => {
  const res = await app.call('GET', `${RELATIONS}/states${query}`, undefined, as);
  return { status: res.status, states: res.body.data?.states };
};
const oneByOne = async (app: BringTestApp, as = AUTRE): Promise<States> => {
  const entries: Array<readonly [string, unknown]> = [];
  for (const kind of RELATION_STATE_KINDS) entries.push([kind, (await app.call('GET', `${RELATIONS}/${kind}`, undefined, as)).body.data]);
  return Object.fromEntries(entries) as States;
};
const servedKinds = (states: States): string[] => RELATION_STATE_KINDS.filter((kind) => (states[kind]?.items.length ?? 0) > 0);

beforeEach(() => { mockCache.clear(); mockSets.clear(); mockBroken.key = ''; freezeClock(NOW); });
afterEach(() => thawClock());

describe('GET /relations/states — le même contenu que les routes unitaires', () => {
  it('rend à un Sang, bloc par bloc, exactement le `data` de chaque route', async () => {
    const app = await buildSharedStatesApp(SANG);
    await shareEveryState(app);
    await drives([AUTRE]);
    const ensemble = await grouped(app);
    const separes = await oneByOne(app);
    await app.close();
    expect(ensemble.status).toBe(200);
    expect(ensemble.states).toEqual(separes);
    expect(servedKinds(ensemble.states)).toEqual(['activity', 'battery', 'call-availability', 'falls', 'local-times', 'motion', 'sleep', 'sos', 'unwell']);
  });

  const situations: ReadonlyArray<readonly [string, SharedStatesOptions]> = [
    ['un Proche', { liens: [lien('CLOSE', 'CLOSE')], reglages: [EVERY_SHARE] }],
    ['un Proche sans accord par personne', { liens: [lien('CLOSE', 'CLOSE')] }],
    ['un Ami', { liens: [lien('FRIEND', 'FRIEND')], reglages: [EVERY_SHARE] }],
    ['une Connaissance', { liens: [lien('ACQUAINTANCE', 'ACQUAINTANCE')], reglages: [EVERY_SHARE] }],
    ['un Sang sans accord global de l’émetteur', { ...SANG, consented: false }],
    ['un Sang dont l’accord n’est donné que d’un côté', { liens: [lien('BLOOD', 'FRIEND')], reglages: [EVERY_SHARE] }],
    ['un Sang que l’émetteur a bloqué', { ...SANG, personnes: { [MOI]: { blockedUserIds: [AUTRE] } } }],
    ['un Sang qui a bloqué l’émetteur', { ...SANG, personnes: { [AUTRE]: { blockedUserIds: [MOI] } } }],
    ['une personne sans lien', { reglages: [EVERY_SHARE] }],
    ['un lecteur dont le compte est désactivé', { ...SANG, personnes: { [AUTRE]: { deactivatedAt: NOW, isActive: false } } }],
  ];

  it.each(situations)('ne sert à %s rien que les routes ne serviraient pas', async (_nom, options) => {
    const app = await buildSharedStatesApp({ liens: [lien('BLOOD', 'BLOOD')], reglages: [EVERY_SHARE], ...options });
    await shareEveryState(app);
    await drives([]);
    const ensemble = await grouped(app);
    const separes = await oneByOne(app);
    await app.close();
    expect(ensemble.states).toEqual(separes);
  });

  it('un inconnu et un bloqué lisent partout « personne »', async () => {
    const lectures = await Promise.all([{ reglages: [EVERY_SHARE] }, { ...SANG, personnes: { [MOI]: { blockedUserIds: [AUTRE] } } }].map(async (options) => {
      const app = await buildSharedStatesApp(options);
      await shareEveryState(app);
      const { states } = await grouped(app);
      await app.close();
      return states;
    }));
    const personne = Object.fromEntries(RELATION_STATE_KINDS.map((kind) => [kind, { items: [] }]));
    expect(lectures).toEqual([personne, personne]);
  });
});

describe('GET /relations/states — les effets de la lecture', () => {
  it('inscrit le lecteur servi : une coupure lui envoie son effacement', async () => {
    const app = await buildSharedStatesApp(SANG);
    await drives([]);
    await grouped(app, '?kinds=motion');
    await app.call('PUT', `${ME}/device/motion/settings`, { sharingEnabled: false }, MOI);
    await app.close();
    expect(app.emissions).toContainEqual(expect.objectContaining({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.MOTION_CLEARED }));
  });

  it('un émetteur dont le verrou reste pris se tait, comme à sa route', async () => {
    const app = await buildSharedStatesApp(SANG);
    await drives([AUTRE]);
    mockCache.set(`motion:lock:${MOI}`, 'pris');
    const [ensemble, separe] = [await grouped(app, '?kinds=motion'), await app.call('GET', `${RELATIONS}/motion`, undefined, AUTRE)];
    await app.close();
    expect(separe.body.data).toEqual({ items: [] });
    expect(ensemble.states).toEqual({ motion: { items: [] } });
  });

  it('les liens et les blocages se lisent une fois pour tous les états', async () => {
    const app = await buildSharedStatesApp(SANG);
    const spies = [app.prisma.userRelation, app.prisma.relationFeatureSetting, app.prisma.user].map((model) => jest.spyOn(model, 'findMany'));
    const reads = (): number => spies.reduce((total, spy) => total + spy.mock.calls.length, 0);
    await oneByOne(app);
    const separate = reads();
    await grouped(app);
    const together = reads() - separate;
    await app.close();
    expect(together).toBeLessThan(separate / 2);
  });
});

describe('GET /relations/states — ce qui est demandé, ce qui manque', () => {
  it('ne rend que les états demandés, et ignore un nom inconnu', async () => {
    const app = await buildSharedStatesApp(SANG);
    const deux = await grouped(app, '?kinds=sleep,motion,locations');
    const aucun = await grouped(app, '?kinds=locations');
    await app.close();
    expect(Object.keys(deux.states).sort()).toEqual(['motion', 'sleep']);
    expect(aucun).toEqual({ status: 200, states: {} });
  });

  it('un état en panne est ABSENT, et les autres sont servis', async () => {
    const app = await buildSharedStatesApp(SANG);
    await shareEveryState(app);
    mockBroken.key = 'sleep';
    const ensemble = await grouped(app, '?kinds=sleep,local-times');
    const seul = await app.call('GET', `${RELATIONS}/sleep`, undefined, AUTRE);
    await app.close();
    expect(seul.status).toBe(500);
    expect(ensemble.status).toBe(200);
    expect(Object.keys(ensemble.states)).toEqual(['local-times']);
    expect(ensemble.states['local-times']?.items).toHaveLength(1);
  });

  it('un état dont le quota est épuisé est ABSENT : la réponse groupée ne contourne pas le compteur de la route', async () => {
    const app = await buildSharedStatesApp(SANG);
    await Promise.all(Array.from({ length: 120 }, () => app.call('GET', `${RELATIONS}/sleep`, undefined, AUTRE)));
    const seul = await app.call('GET', `${RELATIONS}/sleep`, undefined, AUTRE);
    const ensemble = await grouped(app, '?kinds=sleep,motion');
    await app.close();
    expect(seul.status).toBe(429);
    expect(ensemble.states).toEqual({ motion: { items: [] } });
  });
});
