/**
 * #14402 — un consentement de cercle se PROUVE : texte, version, date, retrait
 * (écart E4 de #13942, RGPD art. 7(1)). Les quatre partages du rituel du Sang
 * reçoivent, par partage, une date d'accord (`*GrantedAt`) et la ligne porte la
 * version du texte en vigueur (`consentTextVersion`) ; le retrait date sans
 * effacer l'accord, le ré-accord rafraîchit la date et efface le retrait.
 * Les booléens restent la source d'accès : une ligne héritée sans dates sert
 * toujours, sa preuve sort en `null` (voir export-relations.test.ts).
 *
 * @jest-environment node
 */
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
jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn(async (args: { op: () => Promise<unknown> }) => args.op()),
}));
jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({ sendToUser: async () => [] }),
}));

import { BLOOD_BUNDLE_VERSION } from '@meeshy/shared/utils/blood-bundle';
import { relationsRoutes } from '../../../../routes/relations';
import { relationConsentOf } from '../../../../services/relations/relationConsent';
import { withdrawRitualSharesBetween, withdrawRitualSharesOfUser } from '../../../../services/relations/ritualShareWithdrawal';
import {
  AUTRE, DAY, MOI, NOW, buildRelationApp, demande, freezeClock, lien, semaineActive, thawClock,
  type AppOptions, type TestApp,
} from '../../../helpers/relation-app';
import { buildBringApp, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const PREFIXE = '/api/v1/relations';
const REQUETE = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const TOUS = { listeningTitle: true, locationLive: true, locationHistory: true, locationProximity: true };
const AU_RITUEL = new Date('2026-10-01T00:00:00.000Z');
const AVANT = new Date('2026-10-20T00:00:00.000Z');
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const GRANTED_AT: Readonly<Record<string, string>> = {
  listeningTitleShared: 'listeningTitleGrantedAt',
  locationShared: 'locationGrantedAt',
  locationHistoryShared: 'locationHistoryGrantedAt',
  proximityShared: 'proximityGrantedAt',
};
const WITHDRAWN_AT: Readonly<Record<string, string>> = {
  listeningTitleShared: 'listeningTitleWithdrawnAt',
  locationShared: 'locationWithdrawnAt',
  locationHistoryShared: 'locationHistoryWithdrawnAt',
  proximityShared: 'proximityWithdrawnAt',
};

async function versionParDefaut(): Promise<unknown> {
  const consents = (await import('@meeshy/shared/types/consents')) as unknown as Record<string, unknown>;
  return consents.RELATION_CONSENT_TEXT_VERSION_DEFAULT;
}

async function expectVersionEnVigueur(row: Record<string, unknown>): Promise<void> {
  expect(typeof row.consentTextVersion).toBe('string');
  expect(row.consentTextVersion as string).toMatch(ISO_DATE);
  expect(row.consentTextVersion).toBe(await versionParDefaut());
}

const pret = (extra: AppOptions = {}): AppOptions => ({
  liens: [lien('CLOSE', 'CLOSE', { levelSince: new Date(NOW.getTime() - 200 * DAY) })],
  demandes: [demande(REQUETE, 'pending', MOI, AUTRE, { targetLevel: 'BLOOD' })],
  jours: Array.from({ length: 13 }, (_, i) => semaineActive(i, MOI < AUTRE ? MOI : AUTRE, MOI < AUTRE ? AUTRE : MOI)),
  ...extra,
});

const appliRituel = (options: AppOptions = pret()): Promise<TestApp> =>
  buildRelationApp(async (a) => { await a.register(relationsRoutes, { prefix: PREFIXE }); }, options);

const rituel = (app: TestApp, as: string, other: string, body: Record<string, unknown>) =>
  app.call('POST', `${PREFIXE}/${other}/ritual`, body, as);
const moi = (app: TestApp, body: Record<string, unknown>) => rituel(app, MOI, AUTRE, body);
const autre = (app: TestApp, body: Record<string, unknown>) => rituel(app, AUTRE, MOI, body);

async function deuxHolds(app: TestApp): Promise<string> {
  const token = (await moi(app, { phase: 'start' })).body.data.token as string;
  await moi(app, { phase: 'hold', token });
  await autre(app, { phase: 'hold', token });
  return token;
}

const appliReglages = (options: BringAppOptions = {}): Promise<BringTestApp> =>
  buildBringApp(async (a) => { await a.register(relationsRoutes, { prefix: PREFIXE }); }, options);
const regler = (app: BringTestApp, body: unknown, other = AUTRE, as = MOI) => app.call('PUT', `${PREFIXE}/${other}/settings`, body, as);
const lire = (app: BringTestApp, other = AUTRE, as = MOI) => app.call('GET', `${PREFIXE}/${other}/settings`, undefined, as);
const equipe = (moiRole = 'MODERATOR', autreRole = 'ADMIN'): BringAppOptions => ({
  personnes: { [MOI]: { role: moiRole }, [AUTRE]: { role: autreRole } },
});

beforeEach(() => { cache.clear(); rejeuPosition.mockClear(); freezeClock(NOW); });
afterEach(() => thawClock());

describe('#14402 — accord au rituel v1, partiel', () => {
  it('date seulement les partages à true, versionne la ligne, et garde les booléens', async () => {
    const app = await appliRituel();
    const token = await deuxHolds(app);
    await moi(app, { phase: 'confirm', token, consents: { listeningTitle: true, locationLive: false, locationHistory: true, locationProximity: false } });
    const fin = await autre(app, { phase: 'confirm', token, consents: TOUS });
    await app.close();

    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    const ligneMoi = app.reglages().find((r) => r.ownerId === MOI && r.otherId === AUTRE) as Record<string, unknown>;
    expect(ligneMoi).toMatchObject({ listeningTitleShared: true, locationShared: false, locationHistoryShared: true, proximityShared: false });
    expect(ligneMoi.listeningTitleGrantedAt).toEqual(NOW);
    expect(ligneMoi.locationHistoryGrantedAt).toEqual(NOW);
    expect(ligneMoi.locationGrantedAt ?? null).toBeNull();
    expect(ligneMoi.proximityGrantedAt ?? null).toBeNull();
    await expectVersionEnVigueur(ligneMoi);

    const ligneAutre = app.reglages().find((r) => r.ownerId === AUTRE && r.otherId === MOI) as Record<string, unknown>;
    for (const colonne of Object.values(GRANTED_AT)) expect(ligneAutre[colonne]).toEqual(NOW);
    expect(ligneAutre.consentTextVersion).toBe(ligneMoi.consentTextVersion);
  });

  it('quatre refus : aucune date d’accord ni version, le Sang se scelle quand même', async () => {
    const app = await appliRituel();
    const token = await deuxHolds(app);
    const refus = { listeningTitle: false, locationLive: false, locationHistory: false, locationProximity: false };
    await moi(app, { phase: 'confirm', token, consents: refus });
    const fin = await autre(app, { phase: 'confirm', token, consents: refus });
    await app.close();

    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    for (const ligne of app.reglages()) {
      for (const colonne of Object.values(GRANTED_AT)) expect((ligne as Record<string, unknown>)[colonne] ?? null).toBeNull();
      expect((ligne as Record<string, unknown>).consentTextVersion ?? null).toBeNull();
    }
  });

  it('accord au palier : les quatre dates sont posées, bloodBundleAcceptedAt/Version inchangés', async () => {
    const app = await appliRituel();
    const token = await deuxHolds(app);
    const palier = { acceptsBloodBundle: true, version: BLOOD_BUNDLE_VERSION };
    await moi(app, { phase: 'confirm', token, consents: palier });
    const fin = await autre(app, { phase: 'confirm', token, consents: palier });
    await app.close();

    expect(fin.body.data).toMatchObject({ completed: true, level: 'BLOOD' });
    for (const ligne of app.reglages()) {
      expect(ligne).toMatchObject({ bloodBundleAcceptedAt: NOW, bloodBundleVersion: BLOOD_BUNDLE_VERSION });
      for (const colonne of Object.values(GRANTED_AT)) expect((ligne as Record<string, unknown>)[colonne]).toEqual(NOW);
      await expectVersionEnVigueur(ligne as Record<string, unknown>);
    }
  });
});

describe('#14402 — accord hors rituel entre comptes d’équipe', () => {
  it('date chaque partage accordé au même instant et versionne la ligne', async () => {
    const app = await appliReglages(equipe());
    const res = await regler(app, { locationShared: true, proximityShared: true });
    await app.close();

    expect(res.status).toBe(200);
    const ligne = app.reglages.get(`${MOI}:${AUTRE}`) as Record<string, unknown>;
    expect(ligne).toMatchObject({ locationShared: true, proximityShared: true, consentedAt: NOW });
    expect(ligne.locationGrantedAt).toEqual(NOW);
    expect(ligne.proximityGrantedAt).toEqual(NOW);
    expect(ligne.listeningTitleGrantedAt ?? null).toBeNull();
    expect(ligne.locationHistoryGrantedAt ?? null).toBeNull();
    await expectVersionEnVigueur(ligne);
  });

  it('le client ne fournit jamais date ni version : un corps qui les porte est refusé, rien ne s’écrit', async () => {
    const app = await appliReglages(equipe());
    const avecVersion = await regler(app, { locationShared: true, consentTextVersion: '1999-01-01' });
    const avecDate = await regler(app, { locationShared: true, locationGrantedAt: '2026-01-01T00:00:00.000Z' });
    await app.close();

    expect([avecVersion.status, avecDate.status]).toEqual([400, 400]);
    expect(app.reglages.has(`${MOI}:${AUTRE}`)).toBe(false);
  });

  it('ré-accord après retrait : date rafraîchie, retrait effacé, version re-posée', async () => {
    const app = await appliReglages(equipe());
    await regler(app, { listeningTitleShared: true, locationShared: true });
    jest.setSystemTime(new Date(NOW.getTime() + DAY));
    await regler(app, { locationShared: false });
    const retiree = { ...(app.reglages.get(`${MOI}:${AUTRE}`) as Record<string, unknown>) };
    jest.setSystemTime(new Date(NOW.getTime() + 2 * DAY));
    const retour = await regler(app, { locationShared: true });
    await app.close();

    expect(retiree.locationWithdrawnAt).toEqual(new Date(NOW.getTime() + DAY));
    expect(retiree.locationGrantedAt).toEqual(NOW);
    expect(retour.status).toBe(200);
    const ligne = app.reglages.get(`${MOI}:${AUTRE}`) as Record<string, unknown>;
    expect(ligne.locationGrantedAt).toEqual(new Date(NOW.getTime() + 2 * DAY));
    expect(ligne.locationWithdrawnAt ?? null).toBeNull();
    expect(ligne.listeningTitleGrantedAt).toEqual(NOW);
    await expectVersionEnVigueur(ligne);
  });
});

describe('#14402 — le retrait conserve l’historique de l’accord', () => {
  const sangHerite = (): BringAppOptions => ({
    liens: [lien('BLOOD', 'BLOOD')],
    reglages: [{
      ownerId: MOI, otherId: AUTRE, bringBlockedAt: null, consentedAt: AU_RITUEL, consentTextVersion: '2026-10-31',
      listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: false,
      listeningTitleGrantedAt: AU_RITUEL, locationGrantedAt: AU_RITUEL, locationHistoryGrantedAt: AU_RITUEL, proximityGrantedAt: AU_RITUEL,
      proximityWithdrawnAt: AVANT,
    }],
  });

  it('retrait par réglage : *WithdrawnAt posé, *GrantedAt gardé, un déjà éteint garde sa date', async () => {
    const app = await appliReglages(sangHerite());
    const res = await regler(app, { locationShared: false, proximityShared: false });
    await app.close();

    expect(res.status).toBe(200);
    const ligne = app.reglages.get(`${MOI}:${AUTRE}`) as Record<string, unknown>;
    expect(ligne).toMatchObject({ locationShared: false, locationWithdrawnAt: NOW, locationGrantedAt: AU_RITUEL, proximityWithdrawnAt: AVANT, proximityGrantedAt: AU_RITUEL, consentTextVersion: '2026-10-31' });
    expect(ligne.listeningTitleGrantedAt).toEqual(AU_RITUEL);
    expect(ligne.listeningTitleWithdrawnAt ?? null).toBeNull();
  });

  it('baisse de niveau : daté chez le propriétaire, sans date chez l’autre, *GrantedAt jamais réécrit', async () => {
    const ligne = (ownerId: string, otherId: string) => ({
      ownerId, otherId, listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true,
      listeningTitleGrantedAt: AU_RITUEL, locationGrantedAt: AU_RITUEL, locationHistoryGrantedAt: AU_RITUEL, proximityGrantedAt: AU_RITUEL,
    });
    const rows = [ligne(MOI, AUTRE), ligne(AUTRE, MOI)];
    const updates: Array<{ where: { ownerId: string; otherId: string }; data: Record<string, unknown> }> = [];
    const prisma = {
      relationFeatureSetting: {
        findUnique: jest.fn(async (args: { where: { ownerId_otherId: { ownerId: string; otherId: string } } }) =>
          rows.find((r) => r.ownerId === args.where.ownerId_otherId.ownerId && r.otherId === args.where.ownerId_otherId.otherId) ?? null),
        updateMany: jest.fn(async (args: { where: { ownerId: string; otherId: string }; data: Record<string, unknown> }) => { updates.push(args); return { count: 1 }; }),
      },
      notification: { findRaw: jest.fn(async () => []), deleteMany: jest.fn(async () => ({ count: 0 })) },
    };
    await withdrawRitualSharesBetween(prisma as never, { actorId: MOI, otherId: AUTRE, at: NOW });

    expect(updates).toHaveLength(2);
    const acteur = updates.find((u) => u.where.ownerId === MOI) as typeof updates[number];
    const autreSens = updates.find((u) => u.where.ownerId === AUTRE) as typeof updates[number];
    for (const colonne of Object.values(WITHDRAWN_AT)) expect(acteur.data[colonne]).toEqual(NOW);
    for (const colonne of Object.values(GRANTED_AT)) expect(Object.keys(acteur.data)).not.toContain(colonne);
    expect(acteur.data).not.toHaveProperty('consentTextVersion');
    for (const colonne of Object.values(WITHDRAWN_AT)) expect(Object.keys(autreSens.data)).not.toContain(colonne);
    for (const colonne of Object.values(GRANTED_AT)) expect(Object.keys(autreSens.data)).not.toContain(colonne);
    expect(autreSens.data).toMatchObject({ listeningTitleShared: false, locationShared: false, locationHistoryShared: false, proximityShared: false });
  });

  it('départ d’un compte : les partages s’éteignent sans date ni réécriture de *GrantedAt', async () => {
    const updates: Array<{ data: Record<string, unknown> }> = [];
    const prisma = {
      relationFeatureSetting: { updateMany: jest.fn(async (args: { data: Record<string, unknown> }) => { updates.push(args); return { count: 1 }; }) },
      notification: { findRaw: jest.fn(async () => []), deleteMany: jest.fn(async () => ({ count: 0 })) },
    };
    await withdrawRitualSharesOfUser(prisma as never, { userId: MOI });

    expect(updates.length).toBeGreaterThan(0);
    expect(updates[0].data).toMatchObject({ listeningTitleShared: false, locationShared: false, locationHistoryShared: false, proximityShared: false });
    for (const { data } of updates) {
      for (const colonne of [...Object.values(GRANTED_AT), ...Object.values(WITHDRAWN_AT)]) expect(Object.keys(data)).not.toContain(colonne);
    }
  });

  it('ligne héritée sans *GrantedAt ni version : l’accès est servi, la lecture n’en fabrique pas', async () => {
    const app = await appliReglages({
      liens: [lien('BLOOD', 'BLOOD')],
      reglages: [{
        ownerId: MOI, otherId: AUTRE, bringBlockedAt: null, consentedAt: AU_RITUEL,
        listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true,
      }],
    });
    const res = await lire(app);
    const lus = await Promise.all([
      relationConsentOf(app.prisma, { ownerId: MOI, otherId: AUTRE, feature: 'listening.title' }),
      relationConsentOf(app.prisma, { ownerId: MOI, otherId: AUTRE, feature: 'location.live' }),
      relationConsentOf(app.prisma, { ownerId: MOI, otherId: AUTRE, feature: 'location.history' }),
      relationConsentOf(app.prisma, { ownerId: MOI, otherId: AUTRE, feature: 'location.proximity' }),
    ]);
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true });
    expect(lus).toEqual(['granted', 'granted', 'granted', 'granted']);
    const ligne = app.reglages.get(`${MOI}:${AUTRE}`) as Record<string, unknown>;
    for (const colonne of Object.values(GRANTED_AT)) expect(ligne[colonne] ?? null).toBeNull();
    expect(ligne.consentTextVersion ?? null).toBeNull();
  });
});
