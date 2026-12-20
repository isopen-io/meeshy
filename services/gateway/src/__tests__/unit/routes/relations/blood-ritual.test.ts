/**
 * #13933 — le rituel du Sang : un jeton synchronisé, une fenêtre courte, une double
 * confirmation, et l'accord à tout ce que le Sang ouvre (#25261) — pour tous les âges.
 *
 * @jest-environment node
 */
import { BLOOD_BUNDLE_VERSION } from '@meeshy/shared/utils/blood-bundle';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
const cache = new Map<string, { value: string; expiresAt: number }>();
jest.mock('../../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../../services/CacheStore') as object),
  getCacheStore: () => ({
    get: async (key: string) => {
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
    del: async (key: string) => { cache.delete(key); },
  }),
}));

const rejeuPosition = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('../../../../services/sharedLocation/sharedLocationDeps', () => ({
  ...(jest.requireActual('../../../../services/sharedLocation/sharedLocationDeps') as object),
  refreshSharedLocationAfter: (...args: unknown[]) => rejeuPosition(...args),
}));

import { relationsRoutes } from '../../../../routes/relations';
import { pointVeilOf, ownersHidingFrom, readersSparedByGlobalGhost } from '../../../../services/bloodLocation/bloodLocationVeil';
import { bloodLockStateBetween } from '../../../../services/relations/bloodLock';
import { messagingWorld, table, type Row } from '../../../helpers/messaging-circle-world';
import { lowerPair } from '../../../../services/relations/userRelationWriter';
import { RELATION_RITUAL_SHARE_WITHDRAWN_AT } from '@meeshy/shared/types/relation-person-settings';
import { BLOOD_PROXIMITY_NOTIFICATION_TYPE } from '@meeshy/shared/types/blood-location';
import {
  AUTRE, DAY, MOI, NOW, TIERS, buildRelationApp, demande, freezeClock, lien, semaineActive, thawClock,
  type AppOptions, type TestApp,
} from '../../../helpers/relation-app';

const LOW = MOI < AUTRE ? MOI : AUTRE;
const HIGH = MOI < AUTRE ? AUTRE : MOI;
const PREFIXE = '/api/v1/relations';
const REQUETE = 'aaaaaaaaaaaaaaaaaaaaaaaa';
/** L'accord au palier courant : la seule confirmation qui scelle un Sang (#25261). */
const PALIER = { acceptsBloodBundle: true, version: BLOOD_BUNDLE_VERSION };
/** Les quatre interrupteurs d'un client qui ne montre pas la liste : ils ne scellent rien (#25261). */
const TOUS = { listeningTitle: true, locationLive: true, locationHistory: true, locationProximity: true };

const pret = (extra: AppOptions = {}): AppOptions => ({
  liens: [lien('CLOSE', 'CLOSE', { levelSince: new Date(NOW.getTime() - 200 * DAY) })],
  demandes: [demande(REQUETE, 'pending', MOI, AUTRE, { targetLevel: 'BLOOD' })],
  jours: Array.from({ length: 13 }, (_, i) => semaineActive(i, LOW, HIGH)),
  ...extra,
});

const appli = (options: AppOptions = pret()): Promise<TestApp> =>
  buildRelationApp(async (a) => { await a.register(relationsRoutes, { prefix: PREFIXE }); }, options);

const rituel = (app: TestApp, as: string, other: string, body: Record<string, unknown>) =>
  app.call('POST', `${PREFIXE}/${other}/ritual`, body, as);
const moi = (app: TestApp, body: Record<string, unknown>) => rituel(app, MOI, AUTRE, body);
const autre = (app: TestApp, body: Record<string, unknown>) => rituel(app, AUTRE, MOI, body);
const avance = (ms: number) => jest.setSystemTime(new Date(Date.now() + ms));

async function jusquAuxDeuxHolds(app: TestApp) {
  const a = await moi(app, { phase: 'start' });
  const b = await autre(app, { phase: 'start' });
  const token = a.body.data.token as string;
  await moi(app, { phase: 'hold', token });
  await autre(app, { phase: 'hold', token });
  return { token, a, b };
}

beforeEach(() => { cache.clear(); rejeuPosition.mockClear(); freezeClock(NOW); });
afterEach(() => thawClock());

describe('#13933 — le jeton : démarrer et rejoindre', () => {
  it('start rend un jeton, sa fenêtre et prévient l’AUTRE par relation:ritual-started — et seulement lui', async () => {
    const app = await appli();
    const res = await moi(app, { phase: 'start' });
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ token: expect.any(String), holdWindowMs: expect.any(Number), expiresAt: expect.any(String) });
    expect(res.body.data.token.length).toBeGreaterThanOrEqual(16);
    const started = app.emissions.filter((e) => e.event === 'relation:ritual-started');
    expect(started.map((e) => e.room)).toEqual([`user:${AUTRE}`]);
    expect(started[0].payload).toMatchObject({ token: res.body.data.token, userId: MOI });
  });

  it('l’autre qui démarre à son tour REJOINT le même jeton', async () => {
    const app = await appli();
    const a = await moi(app, { phase: 'start' });
    const b = await autre(app, { phase: 'start' });
    await app.close();

    expect(b.status).toBe(200);
    expect(b.body.data.token).toBe(a.body.data.token);
  });

  it('un jeton ne vit que 60 secondes : passé ce délai, plus rien ne se tient', async () => {
    const app = await appli();
    const { token } = (await moi(app, { phase: 'start' })).body.data;
    avance(61_000);
    const res = await moi(app, { phase: 'hold', token });
    await app.close();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RELATION_RITUAL_INVALID');
  });

  it.each(['hold', 'confirm'])('%s sans start préalable : RELATION_RITUAL_INVALID', async (phase) => {
    const app = await appli();
    const res = await moi(app, { phase, token: 'x'.repeat(24), consents: PALIER });
    await app.close();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RELATION_RITUAL_INVALID');
  });

  it('un jeton faux est refusé, et ne défait pas le rituel en cours', async () => {
    const app = await appli();
    const { token } = (await moi(app, { phase: 'start' })).body.data;
    const faux = await moi(app, { phase: 'hold', token: 'y'.repeat(24) });
    const bon = await moi(app, { phase: 'hold', token });
    await app.close();

    expect(faux.status).toBe(409);
    expect(faux.body.code).toBe('RELATION_RITUAL_INVALID');
    expect(bon.status).toBe(200);
  });
});

describe('#13933 — ce qui doit tenir avant d’ouvrir un rituel', () => {
  it('sans demande de Sang EN ATTENTE entre les deux : RELATION_RITUAL_NO_REQUEST', async () => {
    const app = await appli(pret({ demandes: [] }));
    const res = await moi(app, { phase: 'start' });
    await app.close();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RELATION_RITUAL_NO_REQUEST');
  });

  it('une demande de Sang refusée ne rouvre pas de rituel', async () => {
    const app = await appli(pret({ demandes: [demande(REQUETE, 'rejected', MOI, AUTRE, { targetLevel: 'BLOOD' })] }));
    const res = await autre(app, { phase: 'start' });
    await app.close();

    expect(res.body.code).toBe('RELATION_RITUAL_NO_REQUEST');
  });

  it('un tiers ne peut ni démarrer ni rejoindre le rituel d’une paire dont il n’est pas', async () => {
    const app = await appli();
    const res = await rituel(app, TIERS, AUTRE, { phase: 'start' });
    await app.close();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RELATION_RITUAL_NO_REQUEST');
  });

  it('le lien n’est plus Proche : RELATION_PHASE_SKIP', async () => {
    const app = await appli(pret({ liens: [lien('FRIEND', 'FRIEND')] }));
    const res = await moi(app, { phase: 'start' });
    await app.close();

    expect(res.body.code).toBe('RELATION_PHASE_SKIP');
  });

  it('la série n’est plus tenue : RELATION_NOT_ELIGIBLE', async () => {
    const app = await appli(pret({ jours: Array.from({ length: 5 }, (_, i) => semaineActive(i, LOW, HIGH)) }));
    const res = await moi(app, { phase: 'start' });
    await app.close();

    expect(res.body.code).toBe('RELATION_NOT_ELIGIBLE');
  });

  it('une personne bloquée n’ouvre rien', async () => {
    const app = await appli(pret({ bloques: [MOI] }));
    const res = await moi(app, { phase: 'start' });
    await app.close();

    expect(res.status).toBe(409);
  });
});

describe('#13933 — tenir l’écran ensemble', () => {
  it('hold prévient l’autre par relation:ritual-progress', async () => {
    const app = await appli();
    const { token } = (await moi(app, { phase: 'start' })).body.data;
    await moi(app, { phase: 'hold', token });
    await app.close();

    const progress = app.emissions.filter((e) => e.event === 'relation:ritual-progress');
    expect(progress.map((e) => e.room)).toEqual([`user:${AUTRE}`]);
    expect(progress[0].payload).toMatchObject({ token, userId: MOI, stage: 'held' });
  });

  it('confirmer quand l’AUTRE n’a pas tenu l’écran : RELATION_RITUAL_NOT_SYNCHRONISED, rien n’est enregistré', async () => {
    const app = await appli();
    const { token } = (await moi(app, { phase: 'start' })).body.data;
    await moi(app, { phase: 'hold', token });
    const res = await moi(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RELATION_RITUAL_NOT_SYNCHRONISED');
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
  });

  it('l’autre a lâché (son hold a plus de 15 s) : RELATION_RITUAL_LAPSED, le rituel est abandonné, rien n’est enregistré', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    avance(16_000);
    await moi(app, { phase: 'hold', token });
    const res = await moi(app, { phase: 'confirm', token, consents: PALIER });
    const apres = await autre(app, { phase: 'hold', token });
    await app.close();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RELATION_RITUAL_LAPSED');
    expect(apres.body.code).toBe('RELATION_RITUAL_INVALID');
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
    expect(app.store.friendRequests()[0]).toMatchObject({ status: 'pending' });
    expect(app.consents).toEqual([]);
  });
});

describe('#13933 — la double confirmation, et l’accord à tout ce que le Sang ouvre (#25261)', () => {
  it('une seule confirmation n’élève rien : le lien reste Proche', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    const res = await moi(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ completed: false });
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
    expect(app.consents).toEqual([]);
  });

  it('les DEUX confirment : demande acceptée, deux accords à Sang, consentements écrits pour chacun', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const fin = await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(fin.status).toBe(200);
    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'BLOOD', grantedByHigh: 'BLOOD' });
    expect(app.store.friendRequests()[0]).toMatchObject({ status: 'accepted' });
    expect(app.consents).toHaveLength(2);
    expect(app.consents.find((c) => c.ownerId === MOI)).toMatchObject({ otherId: AUTRE, listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true });
    expect(app.consents.find((c) => c.ownerId === AUTRE)).toMatchObject({ otherId: MOI, listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true });
  });

  it('émet relation:ritual-completed et relation:level-raised aux DEUX, avec l’identifiant de l’autre', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    for (const event of ['relation:ritual-completed', 'relation:level-raised']) {
      const sent = app.emissions.filter((e) => e.event === event);
      expect(sent.map((e) => e.room).sort()).toEqual([`user:${MOI}`, `user:${AUTRE}`].sort());
      expect(sent.find((e) => e.room === `user:${MOI}`)?.payload).toMatchObject({ userId: AUTRE, level: 'BLOOD' });
      expect(sent.find((e) => e.room === `user:${AUTRE}`)?.payload).toMatchObject({ userId: MOI, level: 'BLOOD' });
    }
  });

  it('#16987 — le Sang scellé rejoue la projection de la position partagée de la paire, une fois, et seulement à l’achèvement', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    expect(rejeuPosition).not.toHaveBeenCalled();
    await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(rejeuPosition).toHaveBeenCalledTimes(1);
    expect(rejeuPosition.mock.calls[0][1]).toMatchObject({ userA: AUTRE, userB: MOI });
  });

  it.each([
    ['sans consentements', undefined],
    ['un partage manquant', { listeningTitle: true, locationLive: true, locationHistory: true }],
    ['un partage qui n’est pas un booléen', { ...TOUS, locationLive: 'oui' }],
  ])('%s : 400 RELATION_CONSENT_REQUIRED, rien n’est confirmé', async (_nom, consents) => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    const res = await moi(app, { phase: 'confirm', token, ...(consents === undefined ? {} : { consents }) });
    const ensuite = await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RELATION_CONSENT_REQUIRED');
    expect(ensuite.body.data).toMatchObject({ completed: false });
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
  });

  it('un mineur déclaré suit le MÊME rituel et le même consentement : aucune règle d’âge (décision 2026-10-31)', async () => {
    const app = await appli(pret({ naissances: { [MOI]: new Date('2012-03-04'), [AUTRE]: new Date('1988-01-01') } }));
    const { token } = await jusquAuxDeuxHolds(app);
    const sans = await moi(app, { phase: 'confirm', token });
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const fin = await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(sans.body.code).toBe('RELATION_CONSENT_REQUIRED');
    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
  });

  it('confirmer deux fois de suite n’achève pas le rituel à soi seul', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const encore = await moi(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(encore.body.data).toMatchObject({ completed: false });
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
  });

  it('un rituel achevé ne se rejoue pas : le jeton est consommé', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    await autre(app, { phase: 'confirm', token, consents: PALIER });
    const encore = await moi(app, { phase: 'hold', token });
    await app.close();

    expect(encore.body.code).toBe('RELATION_RITUAL_INVALID');
  });

  it('la demande qui ne s’accepte plus à l’achèvement (course) n’enregistre RIEN : ni Sang, ni consentement', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    jest.spyOn(app.prisma.friendRequest as { update: (args: unknown) => Promise<unknown> }, 'update')
      .mockRejectedValueOnce(Object.assign(new Error('déjà tranchée'), { code: 'P2025' }));
    const fin = await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(fin.status).toBe(409);
    expect(fin.body.code).toBe('RELATION_RITUAL_NO_REQUEST');
    expect(app.consents).toEqual([]);
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
  });

  it('solde la notification de demande du RECEVEUR : elle ne propose plus d’accepter un Sang déjà scellé', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(app.notifier.markFriendRequestNotificationsAsRead).toHaveBeenCalledWith(AUTRE, REQUETE);
  });

  it('ne notifie personne par une notification persistée : le rituel parle par ses événements', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(app.notifier.createSystemNotification).not.toHaveBeenCalled();
    expect(app.notifier.createFriendAcceptedNotification).not.toHaveBeenCalled();
  });
});

describe('#14924 — course rituel ↔ baisse : un Sang qui tombe pendant l’écriture des consentements ne laisse aucun partage', () => {
  it('le lien tombe sous le Sang entre le scellement et l’écriture des consentements : les partages sont éteints', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    const upsert = app.prisma.relationFeatureSetting.upsert as (args: unknown) => Promise<unknown>;
    let dropped = false;
    app.prisma.relationFeatureSetting.upsert = async (args: unknown) => {
      if (!dropped) {
        dropped = true;
        await lowerPair(app.store.prisma, { userA: MOI, userB: AUTRE, level: 'CLOSE', at: new Date(Date.now()) });
      }
      return upsert(args);
    };
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const fin = await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(fin.status).toBe(200);
    expect(dropped).toBe(true);
    const lignes = app.reglages();
    expect(lignes).toHaveLength(2);
    lignes.forEach((ligne) => expect(ligne).toMatchObject({ listeningTitleShared: false, locationShared: false, locationHistoryShared: false, proximityShared: false }));
  });

  it('le retrait de la course n’est le geste de personne : aucune date de retrait chez l’un ni chez l’autre', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    const upsert = app.prisma.relationFeatureSetting.upsert as (args: unknown) => Promise<unknown>;
    let dropped = false;
    app.prisma.relationFeatureSetting.upsert = async (args: unknown) => {
      if (!dropped) {
        dropped = true;
        await lowerPair(app.store.prisma, { userA: MOI, userB: AUTRE, level: 'CLOSE', at: new Date(Date.now()) });
      }
      return upsert(args);
    };
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    const dates = Object.values(RELATION_RITUAL_SHARE_WITHDRAWN_AT);
    app.reglages().forEach((ligne) => dates.forEach((date) => expect(ligne[date] ?? null).toBeNull()));
  });

  it('un blocage posé entre le scellement et l’écriture des consentements : les partages sont éteints', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    const upsert = app.prisma.relationFeatureSetting.upsert as (args: unknown) => Promise<unknown>;
    let blocked = false;
    app.prisma.relationFeatureSetting.upsert = async (args: unknown) => {
      if (!blocked) {
        blocked = true;
        app.prisma.user.findFirst = jest.fn(async () => ({ id: AUTRE, blockedUserIds: [MOI] })) as never;
      }
      return upsert(args);
    };
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const fin = await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(fin.status).toBe(200);
    expect(blocked).toBe(true);
    const lignes = app.reglages();
    expect(lignes).toHaveLength(2);
    lignes.forEach((ligne) => expect(ligne).toMatchObject({ listeningTitleShared: false, locationShared: false, locationHistoryShared: false, proximityShared: false }));
  });
});

describe('#20362 — le rituel recueille UN accord, celui du palier entier, versionné', () => {
  it('l\'accord au palier s\'écrit daté et versionné pour chacun, avec les partages du rituel ouverts', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const fin = await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    for (const [ownerId, otherId] of [[MOI, AUTRE], [AUTRE, MOI]]) {
      expect(app.consents.find((c) => c.ownerId === ownerId)).toMatchObject({
        otherId, bloodBundleVersion: BLOOD_BUNDLE_VERSION, bloodBundleAcceptedAt: expect.any(Date),
        listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true,
      });
    }
  });

  it('#25261 — un ancien client qui garde un partage fermé n’achève pas le rituel face à l’accord au palier : 400, rien d’écrit, pas même l’accord de l’autre', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const fin = await autre(app, { phase: 'confirm', token, consents: { ...TOUS, locationLive: false } });
    await app.close();

    expect([fin.status, fin.body.code]).toEqual([400, 'RELATION_CONSENT_REQUIRED']);
    expect(app.consents).toEqual([]);
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
    expect(app.store.friendRequests()[0]).toMatchObject({ status: 'pending' });
  });

  it('une version périmée ou un accord refusé ne confirme pas : 409 RELATION_BLOOD_BUNDLE_OUTDATED, 400 RELATION_CONSENT_REQUIRED', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    const perime = await moi(app, { phase: 'confirm', token, consents: { acceptsBloodBundle: true, version: '2020-01-01' } });
    const refus = await moi(app, { phase: 'confirm', token, consents: { acceptsBloodBundle: false, version: BLOOD_BUNDLE_VERSION } });
    await app.close();

    expect([perime.status, perime.body.code]).toEqual([409, 'RELATION_BLOOD_BUNDLE_OUTDATED']);
    expect([refus.status, refus.body.code]).toEqual([400, 'RELATION_CONSENT_REQUIRED']);
  });

  it('un nouveau rituel confirmé en quatre « oui » réécrit l’accord à sa propre date : une acceptation d’un rituel passé ne survit pas', async () => {
    const ancien = { ownerId: AUTRE, otherId: MOI, bloodBundleAcceptedAt: new Date('2026-11-01T00:00:00.000Z'), bloodBundleVersion: '2020-01-01' };
    const app = await appli(pret({ reglages: [ancien] }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(fin.body.data).toMatchObject({ completed: true });
    const ligne = app.reglages().find((r) => r.ownerId === AUTRE && r.otherId === MOI);
    expect(ligne).toMatchObject({ locationShared: true, bloodBundleAcceptedAt: NOW, bloodBundleVersion: BLOOD_BUNDLE_VERSION });
  });

  it('constat A par le rituel — 14 ans face à 30 : les partages s\'écrivent, JAMAIS l\'accord au palier, et à la majorité le fantôme global masque encore', async () => {
    const naissances = { [MOI]: new Date('2012-03-04T00:00:00.000Z'), [AUTRE]: new Date('1996-01-01T00:00:00.000Z') };
    const app = await appli(pret({ naissances }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const fin = await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    const lignes = app.reglages();
    for (const [ownerId, otherId] of [[MOI, AUTRE], [AUTRE, MOI]]) {
      const ligne = lignes.find((r) => r.ownerId === ownerId && r.otherId === otherId);
      expect(ligne).toMatchObject({ listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true });
      expect(ligne?.bloodBundleAcceptedAt ?? null).toBeNull();
      expect(ligne?.bloodBundleVersion ?? null).toBeNull();
    }

    thawClock();
    freezeClock(new Date('2031-11-01T12:00:00.000Z'));
    const fantome = new Date('2026-11-01T00:00:00.000Z');
    const monde = messagingWorld({ links: [[MOI, AUTRE, 'BLOOD']], users: [{ id: MOI, birthDate: naissances[MOI], locationGhostAt: fantome }, { id: AUTRE, birthDate: naissances[AUTRE], locationGhostAt: fantome }] });
    const prisma = { ...monde.prisma, relationFeatureSetting: table(lignes as Row[]) };
    const voileMoi = await pointVeilOf(prisma as never, MOI);
    const voileAutre = await pointVeilOf(prisma as never, AUTRE);
    const caches = await ownersHidingFrom(prisma as never, AUTRE, [MOI]);

    expect([voileMoi.everyone, voileAutre.everyone]).toEqual([true, true]);
    expect([...caches]).toEqual([MOI]);
  });
});

describe('#25261 — entrer en Sang vaut accord à tout ce que le Sang ouvre, quel que soit le client', () => {
  const ADULTES = { [MOI]: new Date('1990-01-01T00:00:00.000Z'), [AUTRE]: new Date('1988-01-01T00:00:00.000Z') };
  const scelle = async (moiDit: Record<string, unknown>, autreDit: Record<string, unknown>, options: AppOptions = pret({ naissances: ADULTES })) => {
    const app = await appli(options);
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: moiDit });
    const fin = await autre(app, { phase: 'confirm', token, consents: autreDit });
    await app.close();
    return { app, fin };
  };
  const ligneDe = (app: TestApp, ownerId: string, otherId: string) => app.reglages().find((r) => r.ownerId === ownerId && r.otherId === otherId);
  const OUVERT = { listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true };

  it('bout en bout — un Sang scellé par quatre « oui » est épargné par le fantôme de position et verrouillé, sur les vraies gardes', async () => {
    const { app, fin } = await scelle(TOUS, TOUS);

    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    const monde = messagingWorld({
      links: [[MOI, AUTRE, 'BLOOD']],
      users: [{ id: MOI, birthDate: ADULTES[MOI], locationGhostAt: NOW }, { id: AUTRE, birthDate: ADULTES[AUTRE], locationGhostAt: NOW }],
    });
    const lignes = table(app.reglages() as Row[]);
    const reglages = { ...lignes, findUnique: (args: { where: Row; select?: Record<string, unknown> }) => lignes.findUnique({ ...args, where: (args.where.ownerId_otherId as Row | undefined) ?? args.where }) };
    const prisma = { ...monde.prisma, relationFeatureSetting: reglages } as never;

    expect([...(await readersSparedByGlobalGhost(prisma, MOI))]).toEqual([AUTRE]);
    expect([...(await readersSparedByGlobalGhost(prisma, AUTRE))]).toEqual([MOI]);
    expect((await bloodLockStateBetween(prisma, MOI, AUTRE)).locked).toBe(true);
    expect((await bloodLockStateBetween(prisma, AUTRE, MOI)).locked).toBe(true);
  });

  it('quatre « oui » des deux côtés : chacun porte l’accord au palier, à la version courante, datée du scellement, et les quatre partages ouverts', async () => {
    const { app } = await scelle(TOUS, TOUS);

    for (const [ownerId, otherId] of [[MOI, AUTRE], [AUTRE, MOI]]) {
      expect(ligneDe(app, ownerId, otherId)).toMatchObject({ ...OUVERT, bloodBundleVersion: BLOOD_BUNDLE_VERSION, bloodBundleAcceptedAt: NOW });
    }
  });

  it('un côté en quatre « oui », l’autre en accord au palier : les deux portent l’accord', async () => {
    const { app, fin } = await scelle(TOUS, { acceptsBloodBundle: true, version: BLOOD_BUNDLE_VERSION });

    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    for (const [ownerId, otherId] of [[MOI, AUTRE], [AUTRE, MOI]]) {
      expect(ligneDe(app, ownerId, otherId)).toMatchObject({ ...OUVERT, bloodBundleVersion: BLOOD_BUNDLE_VERSION, bloodBundleAcceptedAt: NOW });
    }
  });

  it.each(['listeningTitle', 'locationLive', 'locationHistory', 'locationProximity'])('garder « %s » fermé n’entre pas en Sang : 400, rien d’écrit, rien dit à l’autre, la demande attend, et le rituel se rejoue', async (ferme) => {
    const app = await appli(pret({ naissances: ADULTES }));
    const { token } = await jusquAuxDeuxHolds(app);
    const avant = app.emissions.length;
    const refus = await moi(app, { phase: 'confirm', token, consents: { ...TOUS, [ferme]: false } });
    const emisAuRefus = app.emissions.slice(avant);
    const seul = await autre(app, { phase: 'confirm', token, consents: TOUS });
    const ecritAvantRejeu = [...app.consents];
    const etatAvantRejeu = { relation: app.store.relations()[0], demande: app.store.friendRequests()[0] };
    const rejeu = await moi(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect([refus.status, refus.body.code]).toEqual([400, 'RELATION_CONSENT_REQUIRED']);
    expect(emisAuRefus).toEqual([]);
    expect(seul.body.data).toMatchObject({ completed: false });
    expect(ecritAvantRejeu).toEqual([]);
    expect(etatAvantRejeu.relation).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
    expect(etatAvantRejeu.demande).toMatchObject({ status: 'pending' });
    expect(rejeu.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    expect(ligneDe(app, MOI, AUTRE)).toMatchObject({ ...OUVERT, bloodBundleVersion: BLOOD_BUNDLE_VERSION });
  });

  it('un « non » donné des DEUX côtés : aucun Sang, aucune ligne', async () => {
    const ferme = { ...TOUS, locationLive: false };
    const { app, fin } = await scelle(ferme, ferme);

    expect([fin.status, fin.body.code]).toEqual([400, 'RELATION_CONSENT_REQUIRED']);
    expect(app.consents).toEqual([]);
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
  });

  it('sous la protection d’un mineur, quatre « oui » écrivent les partages, JAMAIS l’accord (C7, ré-audit #20361 constat 2)', async () => {
    const naissances = { [MOI]: new Date('2012-03-04T00:00:00.000Z'), [AUTRE]: new Date('1996-01-01T00:00:00.000Z') };
    const { app, fin } = await scelle(TOUS, TOUS, pret({ naissances }));

    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    for (const [ownerId, otherId] of [[MOI, AUTRE], [AUTRE, MOI]]) {
      const ligne = ligneDe(app, ownerId, otherId);
      expect(ligne).toMatchObject(OUVERT);
      expect([ligne?.bloodBundleAcceptedAt ?? null, ligne?.bloodBundleVersion ?? null]).toEqual([null, null]);
    }
  });

  it('un rituel ouvert AVANT ce lot, où l’autre a confirmé un refus à l’ancienne : sa confirmation ne compte pas, rien ne se scelle', async () => {
    const app = await appli(pret({ naissances: ADULTES }));
    const { token } = await jusquAuxDeuxHolds(app);
    const cle = `relation:ritual:${LOW}:${HIGH}`;
    const stocke = cache.get(cle);
    if (!stocke) throw new Error('état du rituel absent');
    const etat = JSON.parse(stocke.value) as Record<string, unknown>;
    cache.set(cle, { ...stocke, value: JSON.stringify({ ...etat, confirms: { [AUTRE]: { ...TOUS, locationLive: false } } }) });
    const fin = await moi(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(fin.body.data).toMatchObject({ completed: false });
    expect(app.consents).toEqual([]);
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
  });
});

describe('#23353 / #25261 — un rituel ne ferme plus la proximité : les alertes « tout près » restent', () => {
  const alerte = (id: string, ownerId: string, readerId: string) =>
    ({ id, userId: readerId, type: BLOOD_PROXIMITY_NOTIFICATION_TYPE, actor: { id: ownerId } });
  const accordEquipe = { ownerId: AUTRE, otherId: MOI, proximityShared: true, consentedAt: new Date(NOW.getTime() - DAY) };

  it('AUTRE refuse la proximité au rituel : refusé, la ligne de l’accord d’équipe et toutes les alertes restent', async () => {
    const app = await appli(pret({
      reglages: [accordEquipe],
      notifications: [alerte('n1', AUTRE, MOI), alerte('n2', TIERS, MOI), alerte('n3', MOI, AUTRE)],
    }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const fin = await autre(app, { phase: 'confirm', token, consents: { ...TOUS, locationProximity: false } });
    await app.close();

    expect([fin.status, fin.body.code]).toEqual([400, 'RELATION_CONSENT_REQUIRED']);
    expect(app.reglages().find((r) => r.ownerId === AUTRE && r.otherId === MOI)).toMatchObject({ proximityShared: true });
    expect(app.notifications().map((n) => n.id).sort()).toEqual(['n1', 'n2', 'n3']);
  });

  it('AUTRE garde la proximité : rien n’est retiré', async () => {
    const app = await appli(pret({ reglages: [accordEquipe], notifications: [alerte('n1', AUTRE, MOI), alerte('n3', MOI, AUTRE)] }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    await autre(app, { phase: 'confirm', token, consents: PALIER });
    await app.close();

    expect(app.notifications().map((n) => n.id).sort()).toEqual(['n1', 'n3']);
  });
});
