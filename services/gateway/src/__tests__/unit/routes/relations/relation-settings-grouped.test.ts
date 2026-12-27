/**
 * CE QUE JE RÈGLE POUR UNE PERSONNE, EN UNE RÉPONSE (#26646) — `GET /relations/:userId/settings?include=…`.
 *
 * Sans `include`, la réponse d'avant, au champ près. Avec, `domains` porte le `data` exact de chaque route
 * de réglage et `accessLevel` celui de `GET /relations/:userId`. Le réglage de position du Sang garde sa
 * porte et son interdiction de cache.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => {
  const logger = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
  return { enhancedLogger: { ...logger, child: () => logger } };
});
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

import type { FastifyInstance } from 'fastify';
import { RELATION_SETTINGS_DOMAINS, type RelationSettingsDomain } from '@meeshy/shared/types/grouped-settings';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, TIERS, lien, type BringTestApp } from '../../../helpers/bring-app';
import { EVERY_SHARE, ME, RELATIONS, buildSharedStatesApp, type SharedStatesOptions } from '../../../helpers/shared-states-app';

const SANG: SharedStatesOptions = { liens: [lien('BLOOD', 'BLOOD')], reglages: [EVERY_SHARE] };
const PER_PERSON = RELATION_SETTINGS_DOMAINS.filter((domain) => domain !== 'blood-location');
const EVERYTHING = RELATION_SETTINGS_DOMAINS.join(',');

const unitUrl = (domain: RelationSettingsDomain): string =>
  domain === 'blood-location' ? `${ME}/location/blood-settings?userId=${AUTRE}` : `${RELATIONS}/${AUTRE}/${domain}/settings`;

const read = async (app: BringTestApp, include?: string) =>
  (await app.call('GET', `${RELATIONS}/${AUTRE}/settings${include === undefined ? '' : `?include=${include}`}`, undefined, MOI)).body.data;

const oneByOne = async (app: BringTestApp, domains: readonly RelationSettingsDomain[]) => {
  const entries: Array<readonly [string, unknown]> = [];
  for (const domain of domains) entries.push([domain, (await app.call('GET', unitUrl(domain), undefined, MOI)).body.data]);
  return Object.fromEntries(entries);
};

const saved = { ...process.env };
const openBloodLocation = () => {
  process.env.BLOOD_LOCATION_ENABLED = 'true';
  process.env.BLOOD_LOCATION_ALLOWLIST = MOI;
};
beforeEach(() => {
  delete process.env.BLOOD_LOCATION_ENABLED;
  delete process.env.BLOOD_LOCATION_ALLOWLIST;
  freezeClock(NOW);
});
afterEach(() => {
  thawClock();
  process.env = { ...saved };
});

describe('GET /relations/:userId/settings?include=', () => {
  it('sans `include`, la réponse d’avant : ni `domains` ni `accessLevel`', async () => {
    const app = await buildSharedStatesApp(SANG);
    const data = await read(app);
    await app.close();
    expect(data).toEqual(expect.objectContaining({ userId: AUTRE, bringBlocked: false, lockedByLevel: false }));
    expect(data).not.toHaveProperty('domains');
    expect(data).not.toHaveProperty('accessLevel');
  });

  const locked = { ...EVERY_SHARE, bloodBundleAcceptedAt: NOW, bloodBundleVersion: 'v1', sleepShared: false, ghostAt: NOW, proximityRadiusMeters: 300 };
  const situations: ReadonlyArray<readonly [string, SharedStatesOptions]> = [
    ['un Sang', SANG],
    ['un Sang dont le palier est accepté', { liens: [lien('BLOOD', 'BLOOD')], reglages: [locked] }],
    ['un Proche', { liens: [lien('CLOSE', 'CLOSE')], reglages: [EVERY_SHARE] }],
    ['un Ami sans réglage', { liens: [lien('FRIEND', 'FRIEND')] }],
    ['un Sang que j’ai bloqué', { ...SANG, personnes: { [MOI]: { blockedUserIds: [AUTRE] } } }],
    ['un Sang qui m’a bloqué', { ...SANG, personnes: { [AUTRE]: { blockedUserIds: [MOI] } } }],
    ['un compte désactivé', { ...SANG, personnes: { [AUTRE]: { deactivatedAt: NOW, isActive: false } } }],
    ['un inconnu', {}],
    ['un collègue de l’équipe', { personnes: { [MOI]: { role: 'ANALYST' }, [AUTRE]: { role: 'MODERATOR' } } }],
  ];

  it.each(situations)('pour %s, chaque bloc est le `data` de sa route, à côté des réglages d’avant', async (_nom, options) => {
    openBloodLocation();
    const app = await buildSharedStatesApp(options);
    const { domains, accessLevel, ...settings } = await read(app, EVERYTHING);
    const before = await read(app);
    const separate = await oneByOne(app, RELATION_SETTINGS_DOMAINS);
    const link = (await app.call('GET', `${RELATIONS}/${AUTRE}`, undefined, MOI)).body.data;
    await app.close();
    expect(settings).toEqual(before);
    expect(domains).toEqual(separate);
    expect(accessLevel).toBe(link.accessLevel);
  });

  it('ne rend que les domaines demandés, et ignore un nom inconnu', async () => {
    const app = await buildSharedStatesApp(SANG);
    const deux = await read(app, 'sleep,motion,history');
    await app.close();
    expect(Object.keys(deux.domains).sort()).toEqual(['motion', 'sleep']);
  });

  it('le réglage de position est ABSENT quand le partage du Sang est fermé, comme sa route', async () => {
    const app = await buildSharedStatesApp(SANG);
    const data = await read(app, EVERYTHING);
    const seule = await app.call('GET', unitUrl('blood-location'), undefined, MOI);
    await app.close();
    expect(seule.status).toBe(404);
    expect(Object.keys(data.domains).sort()).toEqual([...PER_PERSON].sort());
  });

  it('un domaine en panne est ABSENT, et les réglages d’avant sont servis', async () => {
    const app = await buildSharedStatesApp(SANG);
    const findMany = app.prisma.relationFeatureSetting.findMany;
    app.prisma.relationFeatureSetting.findMany = jest.fn(async (args: { select?: Record<string, unknown> }) => {
      if (args.select !== undefined && 'sleepShared' in args.select) throw new Error('lecture en panne');
      return findMany(args);
    });
    const res = await app.call('GET', `${RELATIONS}/${AUTRE}/settings?include=sleep,battery`, undefined, MOI);
    const seul = await app.call('GET', unitUrl('sleep'), undefined, MOI);
    await app.close();
    expect(seul.status).toBe(500);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data.domains)).toEqual(['battery']);
    expect(res.body.data.bringBlocked).toBe(false);
  });

  it('un domaine dont le quota est épuisé est ABSENT', async () => {
    const app = await buildSharedStatesApp(SANG);
    await Promise.all(Array.from({ length: 120 }, () => app.call('GET', unitUrl('sleep'), undefined, MOI)));
    const data = await read(app, 'sleep,battery');
    await app.close();
    expect(Object.keys(data.domains)).toEqual(['battery']);
  });

  it('`accessLevel` prend un jeton au compteur de GET /relations/:userId, et manque quand il est épuisé', async () => {
    const app = await buildSharedStatesApp(SANG);
    const link = () => app.call('GET', `${RELATIONS}/${AUTRE}`, undefined, MOI);
    const first = await read(app, 'battery');
    const beforeTheLast = await Promise.all(Array.from({ length: 119 }, link));
    const after = await read(app, 'battery');
    const refused = await link();
    await app.close();
    expect(first.accessLevel).toBe('BLOOD');
    expect(beforeTheLast.every(({ status }) => status === 200)).toBe(true);
    expect(refused.status).toBe(429);
    expect(after).not.toHaveProperty('accessLevel');
    expect(Object.keys(after.domains)).toEqual(['battery']);
  });

  it('interdit de garder la réponse dès qu’elle porte le réglage de position, et seulement là', async () => {
    openBloodLocation();
    let server: FastifyInstance | undefined;
    const app = await buildSharedStatesApp({ ...SANG, extra: async (fastify) => { server = fastify as unknown as FastifyInstance; } });
    const cacheOf = async (include: string) =>
      (await server!.inject({ method: 'GET', url: `${RELATIONS}/${AUTRE}/settings${include}` })).headers['cache-control'];
    const headers = [await cacheOf(''), await cacheOf('?include=battery'), await cacheOf('?include=battery,blood-location')];
    await app.close();
    expect(headers).toEqual([undefined, undefined, 'private, no-store']);
  });

  it('garde les refus d’avant : soi-même, un identifiant illisible', async () => {
    const app = await buildSharedStatesApp(SANG);
    const statuses = [await app.call('GET', `${RELATIONS}/${MOI}/settings?include=sleep`, undefined, MOI), await app.call('GET', `${RELATIONS}/pas-un-id/settings?include=sleep`, undefined, TIERS)].map((res) => res.status);
    await app.close();
    expect(statuses).toEqual([400, 400]);
  });
});
