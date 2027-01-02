/**
 * #13933 — le rituel du Sang : un jeton synchronisé, une fenêtre courte, une double
 * confirmation, un consentement feature par feature — pour tous les âges.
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
import { pointVeilOf, ownersHidingFrom } from '../../../../services/bloodLocation/bloodLocationVeil';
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
    const res = await moi(app, { phase, token: 'x'.repeat(24), consents: TOUS });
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
    const res = await moi(app, { phase: 'confirm', token, consents: TOUS });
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
    const res = await moi(app, { phase: 'confirm', token, consents: TOUS });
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

describe('#13933 — la double confirmation et le consentement feature par feature', () => {
  it('une seule confirmation n’élève rien : le lien reste Proche', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    const res = await moi(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ completed: false });
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
    expect(app.consents).toEqual([]);
  });

  it('les DEUX confirment : demande acceptée, deux accords à Sang, consentements écrits pour chacun', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const fin = await autre(app, { phase: 'confirm', token, consents: { ...TOUS, locationLive: false } });
    await app.close();

    expect(fin.status).toBe(200);
    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'BLOOD', grantedByHigh: 'BLOOD' });
    expect(app.store.friendRequests()[0]).toMatchObject({ status: 'accepted' });
    expect(app.consents).toHaveLength(2);
    expect(app.consents.find((c) => c.ownerId === MOI)).toMatchObject({ otherId: AUTRE, listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true });
    expect(app.consents.find((c) => c.ownerId === AUTRE)).toMatchObject({ otherId: MOI, locationShared: false, proximityShared: true });
  });

  it('émet relation:ritual-completed et relation:level-raised aux DEUX, avec l’identifiant de l’autre', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    await autre(app, { phase: 'confirm', token, consents: TOUS });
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
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    expect(rejeuPosition).not.toHaveBeenCalled();
    await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(rejeuPosition).toHaveBeenCalledTimes(1);
    expect(rejeuPosition.mock.calls[0][1]).toMatchObject({ userA: AUTRE, userB: MOI });
  });

  it('refuser un partage ne bloque pas le Sang : il est enregistré à faux, par feature', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    const refus = { listeningTitle: false, locationLive: false, locationHistory: false, locationProximity: false };
    await moi(app, { phase: 'confirm', token, consents: refus });
    await autre(app, { phase: 'confirm', token, consents: refus });
    await app.close();

    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'BLOOD', grantedByHigh: 'BLOOD' });
    expect(app.consents.every((c) => c.listeningTitleShared === false && c.locationShared === false && c.locationHistoryShared === false && c.proximityShared === false)).toBe(true);
  });

  it.each([
    ['sans consentements', undefined],
    ['un partage manquant', { listeningTitle: true, locationLive: true, locationHistory: true }],
    ['un partage qui n’est pas un booléen', { ...TOUS, locationLive: 'oui' }],
  ])('%s : 400 RELATION_CONSENT_REQUIRED, rien n’est confirmé', async (_nom, consents) => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    const res = await moi(app, { phase: 'confirm', token, ...(consents === undefined ? {} : { consents }) });
    const ensuite = await autre(app, { phase: 'confirm', token, consents: TOUS });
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
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(sans.body.code).toBe('RELATION_CONSENT_REQUIRED');
    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
  });

  it('confirmer deux fois de suite n’achève pas le rituel à soi seul', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const encore = await moi(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(encore.body.data).toMatchObject({ completed: false });
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
  });

  it('un rituel achevé ne se rejoue pas : le jeton est consommé', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    await autre(app, { phase: 'confirm', token, consents: TOUS });
    const encore = await moi(app, { phase: 'hold', token });
    await app.close();

    expect(encore.body.code).toBe('RELATION_RITUAL_INVALID');
  });

  it('la demande qui ne s’accepte plus à l’achèvement (course) n’enregistre RIEN : ni Sang, ni consentement', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    jest.spyOn(app.prisma.friendRequest as { update: (args: unknown) => Promise<unknown> }, 'update')
      .mockRejectedValueOnce(Object.assign(new Error('déjà tranchée'), { code: 'P2025' }));
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(fin.status).toBe(409);
    expect(fin.body.code).toBe('RELATION_RITUAL_NO_REQUEST');
    expect(app.consents).toEqual([]);
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
  });

  it('solde la notification de demande du RECEVEUR : elle ne propose plus d’accepter un Sang déjà scellé', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(app.notifier.markFriendRequestNotificationsAsRead).toHaveBeenCalledWith(AUTRE, REQUETE);
  });

  it('ne notifie personne par une notification persistée : le rituel parle par ses événements', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    await autre(app, { phase: 'confirm', token, consents: TOUS });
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
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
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
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    await autre(app, { phase: 'confirm', token, consents: TOUS });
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
        // Le blocage est posé dans l'état du double de stockage, pas en
        // remplaçant la requête d'`isBlockedBetween` : la relecture passe
        // par le vrai `user.findFirst` du double.
        app.users.get(AUTRE)!.blockedUserIds = [MOI];
      }
      return upsert(args);
    };
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(fin.status).toBe(200);
    expect(blocked).toBe(true);
    const lignes = app.reglages();
    expect(lignes).toHaveLength(2);
    lignes.forEach((ligne) => expect(ligne).toMatchObject({ listeningTitleShared: false, locationShared: false, locationHistoryShared: false, proximityShared: false }));
  });
});

describe('#20362 — le rituel recueille UN accord, celui du palier entier, versionné', () => {
  const PALIER = { acceptsBloodBundle: true, version: BLOOD_BUNDLE_VERSION };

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

  it('un ancien client (quatre booléens) achève le rituel sans accord au palier : ses refus restent écrits (C4)', async () => {
    const app = await appli();
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const fin = await autre(app, { phase: 'confirm', token, consents: { ...TOUS, locationLive: false } });
    await app.close();

    expect(fin.body.data).toMatchObject({ completed: true });
    const ancien = app.consents.find((c) => c.ownerId === AUTRE);
    expect(ancien).toMatchObject({ locationShared: false, proximityShared: true });
    expect(ancien?.bloodBundleAcceptedAt ?? null).toBeNull();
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

  it('un rituel confirmé en v1 efface un accord au palier antérieur : une acceptation périmée ne survit pas au nouveau rituel', async () => {
    const ancien = { ownerId: AUTRE, otherId: MOI, bloodBundleAcceptedAt: new Date('2026-11-01T00:00:00.000Z'), bloodBundleVersion: BLOOD_BUNDLE_VERSION };
    const app = await appli(pret({ reglages: [ancien] }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: PALIER });
    const fin = await autre(app, { phase: 'confirm', token, consents: { ...TOUS, locationLive: false } });
    await app.close();

    expect(fin.body.data).toMatchObject({ completed: true });
    const ligne = app.reglages().find((r) => r.ownerId === AUTRE && r.otherId === MOI);
    expect(ligne).toMatchObject({ locationShared: false, bloodBundleAcceptedAt: null, bloodBundleVersion: null });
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

describe('#23353 — un rituel qui ferme la proximité retire les alertes « tout près » que l’autre tenait', () => {
  const alerte = (id: string, ownerId: string, readerId: string) =>
    ({ id, userId: readerId, type: BLOOD_PROXIMITY_NOTIFICATION_TYPE, actor: { id: ownerId } });
  const accordEquipe = { ownerId: AUTRE, otherId: MOI, proximityShared: true, consentedAt: new Date(NOW.getTime() - DAY) };

  it('AUTRE refuse la proximité au rituel : l’alerte qui le nommait chez MOI disparaît, celles des autres restent', async () => {
    const app = await appli(pret({
      reglages: [accordEquipe],
      notifications: [alerte('n1', AUTRE, MOI), alerte('n2', TIERS, MOI), alerte('n3', MOI, AUTRE)],
    }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const fin = await autre(app, { phase: 'confirm', token, consents: { ...TOUS, locationProximity: false } });
    await app.close();

    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    expect(app.reglages().find((r) => r.ownerId === AUTRE && r.otherId === MOI)).toMatchObject({ proximityShared: false });
    expect(app.notifications().map((n) => n.id).sort()).toEqual(['n2', 'n3']);
  });

  it('AUTRE garde la proximité : rien n’est retiré', async () => {
    const app = await appli(pret({ reglages: [accordEquipe], notifications: [alerte('n1', AUTRE, MOI), alerte('n3', MOI, AUTRE)] }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(app.notifications().map((n) => n.id).sort()).toEqual(['n1', 'n3']);
  });
});

describe('#14586 — le scellement n’écrase pas un retrait fait entre les deux confirmations', () => {
  const ligne = (ownerId: string, otherId: string, extra: Record<string, unknown> = {}) => ({
    ownerId, otherId,
    listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true,
    listeningTitleWithdrawnAt: null, locationWithdrawnAt: null, locationHistoryWithdrawnAt: null, proximityWithdrawnAt: null,
    updatedAt: new Date(NOW.getTime() - DAY),
    ...extra,
  });
  const ligneMoi = (extra: Record<string, unknown> = {}) => ligne(MOI, AUTRE, extra);
  const ligneAutre = (extra: Record<string, unknown> = {}) => ligne(AUTRE, MOI, extra);
  const updateMany = (app: TestApp) => app.prisma.relationFeatureSetting.updateMany as (args: unknown) => Promise<unknown>;
  const upsertReglage = (app: TestApp) => app.prisma.relationFeatureSetting.upsert as (args: unknown) => Promise<unknown>;

  const attendRefus = (app: TestApp, res: Awaited<ReturnType<TestApp['call']>>) => {
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RELATION_RITUAL_SETTINGS_CHANGED');
    expect(app.store.friendRequests()[0]).toMatchObject({ status: 'pending' });
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
    expect(app.consents).toEqual([]);
    expect(app.emissions.filter((e) => e.event === 'relation:ritual-completed' || e.event === 'relation:level-raised')).toEqual([]);
  };

  it('un retrait PUT entre la première et la seconde confirmation refuse le scellement et reste intact', async () => {
    const app = await appli(pret({ reglages: [ligneMoi()] }));
    const { token } = await jusquAuxDeuxHolds(app);
    const premiere = await moi(app, { phase: 'confirm', token, consents: TOUS });
    const retrait = await app.call('PUT', `${PREFIXE}/${AUTRE}/settings`, { locationShared: false }, MOI);
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(premiere.body.data).toMatchObject({ completed: false });
    expect(retrait.status).toBe(200);
    attendRefus(app, fin);
    const ligneApres = app.reglages().find((r) => r.ownerId === MOI && r.otherId === AUTRE);
    expect(ligneApres).toMatchObject({ locationShared: false });
    expect(ligneApres?.locationWithdrawnAt).toEqual(expect.any(Date));
  });

  it('après un refus, le rituel se refait par start', async () => {
    const app = await appli(pret({ reglages: [ligneMoi()] }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    await app.call('PUT', `${PREFIXE}/${AUTRE}/settings`, { locationShared: false }, MOI);
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    const recommence = await moi(app, { phase: 'start' });
    await app.close();

    expect(fin.status).toBe(409);
    expect(fin.body.code).toBe('RELATION_RITUAL_SETTINGS_CHANGED');
    expect(recommence.status).toBe(200);
    expect(recommence.body.data.token).toEqual(expect.any(String));
  });

  it('sans modification entre les deux confirmations, le scellement est normal', async () => {
    const app = await appli(pret({ reglages: [ligneMoi(), ligneAutre()] }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(fin.status).toBe(200);
    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'BLOOD', grantedByHigh: 'BLOOD' });
    expect(app.store.friendRequests()[0]).toMatchObject({ status: 'accepted' });
    expect(app.consents).toHaveLength(2);
    expect(app.reglages().every((r) => r.locationShared === true && r.proximityShared === true)).toBe(true);
  });

  it('seul updatedAt a bougé entre les deux confirmations : le scellement est refusé', async () => {
    const app = await appli(pret({ reglages: [ligneMoi()] }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const plusTard = new Date(NOW.getTime() + DAY);
    await updateMany(app)({ where: { ownerId: MOI, otherId: AUTRE }, data: { updatedAt: plusTard } });
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    attendRefus(app, fin);
    const ligneApres = app.reglages().find((r) => r.ownerId === MOI && r.otherId === AUTRE);
    expect(ligneApres).toMatchObject({ listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true, updatedAt: plusTard });
  });

  it('seule une date *WithdrawnAt a bougé entre les deux confirmations : le scellement est refusé', async () => {
    const app = await appli(pret({ reglages: [ligneMoi()] }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const retraitDate = new Date(NOW.getTime() + 1000);
    await updateMany(app)({ where: { ownerId: MOI, otherId: AUTRE }, data: { locationWithdrawnAt: retraitDate } });
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    attendRefus(app, fin);
    const ligneApres = app.reglages().find((r) => r.ownerId === MOI && r.otherId === AUTRE);
    expect(ligneApres).toMatchObject({ locationShared: true, locationWithdrawnAt: retraitDate, updatedAt: new Date(NOW.getTime() - DAY) });
  });

  it('seul un partage a bougé entre les deux confirmations : le scellement est refusé et le retrait reste sans date', async () => {
    const app = await appli(pret({ reglages: [ligneMoi()] }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    await updateMany(app)({ where: { ownerId: MOI, otherId: AUTRE }, data: { proximityShared: false } });
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    attendRefus(app, fin);
    const ligneApres = app.reglages().find((r) => r.ownerId === MOI && r.otherId === AUTRE);
    expect(ligneApres).toMatchObject({ proximityShared: false, proximityWithdrawnAt: null, updatedAt: new Date(NOW.getTime() - DAY) });
  });

  it('la ligne apparaît entre les deux confirmations : le scellement est refusé', async () => {
    const app = await appli(pret());
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    await upsertReglage(app)({ where: { ownerId_otherId: { ownerId: MOI, otherId: AUTRE } }, create: ligneMoi(), update: {} });
    const consentsAvant = app.consents.length;
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(fin.status).toBe(409);
    expect(fin.body.code).toBe('RELATION_RITUAL_SETTINGS_CHANGED');
    expect(app.store.friendRequests()[0]).toMatchObject({ status: 'pending' });
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
    expect(app.consents).toHaveLength(consentsAvant);
    expect(app.emissions.filter((e) => e.event === 'relation:ritual-completed' || e.event === 'relation:level-raised')).toEqual([]);
  });

  it('la ligne disparaît entre les deux confirmations : le scellement est refusé', async () => {
    const app = await appli(pret({ reglages: [ligneMoi()] }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const lectureDorigine = app.prisma.relationFeatureSetting.findUnique as (args: unknown) => Promise<unknown>;
    app.prisma.relationFeatureSetting.findUnique = (async (args: unknown) => {
      const where = (args as { where: { ownerId_otherId: { ownerId: string } } }).where.ownerId_otherId;
      return where.ownerId === MOI ? null : lectureDorigine(args);
    }) as never;
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    attendRefus(app, fin);
  });

  it('une capture illisible à la première confirmation ne la confirme pas et le rejeu aboutit', async () => {
    const app = await appli(pret({ reglages: [ligneMoi()] }));
    const { token } = await jusquAuxDeuxHolds(app);
    jest.spyOn(app.prisma.relationFeatureSetting as { findUnique: (args: unknown) => Promise<unknown> }, 'findUnique')
      .mockRejectedValueOnce(new Error('lecture illisible'));
    const premiere = await moi(app, { phase: 'confirm', token, consents: TOUS });
    const autreSeul = await autre(app, { phase: 'confirm', token, consents: TOUS });
    const rejeu = await moi(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(premiere.status).toBeGreaterThanOrEqual(400);
    expect(autreSeul.status).toBe(200);
    expect(autreSeul.body.data).toMatchObject({ completed: false });
    expect(rejeu.status).toBe(200);
    expect(rejeu.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'BLOOD', grantedByHigh: 'BLOOD' });
  });

  it('un retrait AVANT la confirmation du concerné est remplacé par sa confirmation fraîche', async () => {
    const app = await appli(pret({ reglages: [ligneMoi()] }));
    const { token } = await jusquAuxDeuxHolds(app);
    const retrait = await app.call('PUT', `${PREFIXE}/${AUTRE}/settings`, { locationShared: false }, MOI);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(retrait.status).toBe(200);
    expect(fin.status).toBe(200);
    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    expect(app.reglages().find((r) => r.ownerId === MOI && r.otherId === AUTRE)).toMatchObject({ locationShared: true });
  });

  it('une reconfirmation recapture : un retrait entre deux confirmations du même ne bloque plus', async () => {
    const app = await appli(pret({ reglages: [ligneMoi()] }));
    const { token } = await jusquAuxDeuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: TOUS });
    const retrait = await app.call('PUT', `${PREFIXE}/${AUTRE}/settings`, { locationShared: false }, MOI);
    const reconfirmation = await moi(app, { phase: 'confirm', token, consents: TOUS });
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(retrait.status).toBe(200);
    expect(reconfirmation.body.data).toMatchObject({ completed: false });
    expect(fin.status).toBe(200);
    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    expect(app.reglages().find((r) => r.ownerId === MOI && r.otherId === AUTRE)).toMatchObject({ locationShared: true });
  });
});
