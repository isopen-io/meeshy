/**
 * #14527 — une paire NON liée ne reçoit plus de `progress.missing` qui trahit
 * l'âge déclaré, l'opposition à la Connaissance automatique (#14406) ou une
 * baisse gravée de l'autre.
 *
 * `POST /relations/:userId/level` (sonde `PUBLIC` sur une paire sans ligne, ou
 * baisse vers `PUBLIC`) rendait, sous Connaissance, la liste interne des
 * natures manquantes à la Connaissance automatique : `[]` quand la paire
 * qualifiait, la liste complète quand elle ne qualifiait pas. Une paire
 * qualifiante restée sans lien se déduisait donc d'un `[]` distinct — l'autre
 * est un mineur déclaré, s'est opposé, ou une baisse est gravée.
 *
 * Critère : pour une paire non liée, `progress.missing` vaut toujours `[]`,
 * champ présent et sans information, que les interactions qualifient ou non la
 * Connaissance et quel que soit l'autre. Au-dessus de Connaissance, la série
 * (`activeWeeks`/`needed`/`eligibleFor`) est inchangée.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

const cacheDel = jest.fn(async (_key: string) => undefined);

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
jest.mock('../../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../../services/CacheStore') as object),
  getCacheStore: () => ({ del: (key: string) => cacheDel(key) }),
}));

const rejudgeTogetherAfter = jest.fn(async (_params: unknown, _pair: unknown) => undefined);
jest.mock('../../../../services/together/togetherDeps', () => ({
  rejudgeTogetherAfter: (params: unknown, pair: unknown) => rejudgeTogetherAfter(params, pair),
}));

import { relationsRoutes } from '../../../../routes/relations';
import { relationsLevelRoutes } from '../../../../routes/relations/level';
import {
  AUTRE, DAY, MOI, NOW, buildRelationApp, freezeClock, lien, semaineActive, thawClock,
  type AppOptions,
} from '../../../helpers/relation-app';

const LOW = MOI < AUTRE ? MOI : AUTRE;
const HIGH = MOI < AUTRE ? AUTRE : MOI;
const PREFIXE = '/api/v1/relations';

const appli = (options: AppOptions = {}) => buildRelationApp(async (a) => {
  await a.register(relationsRoutes, { prefix: PREFIXE });
  await a.register(relationsLevelRoutes, { prefix: PREFIXE });
}, options);

/** Le jour du `NOW` : 10 interactions dans chaque sens, dont un message, une réaction, une vue de post et un audio. */
const jourQualifiant = (): Record<string, unknown> => ({
  userLowId: LOW, userHighId: HIGH, day: '2026-10-31',
  byLowMessage: 4, byLowReaction: 2, byLowPostView: 2, byLowAudio: 2,
  byHighMessage: 4, byHighReaction: 2, byHighPostView: 2, byHighAudio: 2,
});

/** Des messages dans chaque sens, mais aucune autre nature requise : la Connaissance ne qualifie pas. */
const jourNonQualifiant = (): Record<string, unknown> => ({
  userLowId: LOW, userHighId: HIGH, day: '2026-10-31',
  byLowMessage: 12, byHighMessage: 12,
});

const sondePublic = async (options: AppOptions = {}) => {
  const app = await appli(options);
  const res = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'PUBLIC' });
  await app.close();
  return res;
};

beforeEach(() => { freezeClock(NOW); cacheDel.mockClear(); });
afterEach(() => thawClock());

describe('#14527 — POST /relations/:userId/level sur une paire non liée', () => {
  it('sans aucun jour, progress.missing est présent et vide, pas la liste des natures requises', async () => {
    const res = await sondePublic();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ userId: AUTRE, effectiveLevel: 'PUBLIC', grantedByMe: 'PUBLIC' });
    expect('missing' in res.body.data.progress).toBe(true);
    expect(Array.isArray(res.body.data.progress.missing)).toBe(true);
    expect(res.body.data.progress.missing).toEqual([]);
  });

  it('avec un jour non qualifiant, progress.missing est vide comme sans jour : « pas encore » ne se distingue plus de « rien ne manque »', async () => {
    const sansJour = await sondePublic();
    const nonQualifiant = await sondePublic({ jours: [jourNonQualifiant()] });

    expect(nonQualifiant.status).toBe(200);
    expect(nonQualifiant.body.data.progress.missing).toEqual([]);
    expect(nonQualifiant.body.data.progress.missing).toEqual(sansJour.body.data.progress.missing);
  });

  it('avec un jour qualifiant, progress.missing reste [] : le correctif ne remplit pas la liste', async () => {
    const res = await sondePublic({ jours: [jourQualifiant()] });

    expect(res.status).toBe(200);
    expect(res.body.data.progress.missing).toEqual([]);
  });

  it('qualifiant et non qualifiant servent le même missing : l’absence de lien ne se déduit plus d’un [] distinct', async () => {
    const qualifiant = await sondePublic({ jours: [jourQualifiant()] });
    const nonQualifiant = await sondePublic({ jours: [jourNonQualifiant()] });

    expect(qualifiant.body.data.progress.missing).toEqual([]);
    expect(nonQualifiant.body.data.progress.missing).toEqual(qualifiant.body.data.progress.missing);
  });

  it('même jour qualifiant : majeur, mineur déclaré et refus de la Connaissance automatique donnent le corps complet identique', async () => {
    const majeur = await sondePublic({ jours: [jourQualifiant()], naissances: { [AUTRE]: new Date('1990-05-01T00:00:00Z') } });
    const mineur = await sondePublic({ jours: [jourQualifiant()], naissances: { [AUTRE]: new Date('2012-05-01T00:00:00Z') } });
    const refuse = await sondePublic({ jours: [jourQualifiant()], privacy: { [AUTRE]: { autoAcquaintance: false } } });

    expect(majeur.status).toBe(200);
    expect(mineur.body).toEqual(majeur.body);
    expect(refuse.body).toEqual(majeur.body);
    expect(majeur.body.data.progress.missing).toEqual([]);
  });

  it('une baisse gravée vers PUBLIC ne se distingue plus d’une paire sans ligne', async () => {
    const baisse = lien('PUBLIC', 'PUBLIC', {
      transitions: [{ actorId: MOI, from: 'FRIEND', to: 'PUBLIC', at: new Date(NOW.getTime() - DAY) }],
    });
    const avecBaisse = await sondePublic({ liens: [baisse], jours: [jourNonQualifiant()] });
    const sansLigne = await sondePublic({ jours: [jourNonQualifiant()] });

    expect(avecBaisse.status).toBe(200);
    expect(avecBaisse.body.data.progress.missing).toEqual([]);
    expect(avecBaisse.body).toEqual(sansLigne.body);
  });
});

describe('#14527 — régression au-dessus de Connaissance', () => {
  it('une baisse vers Ami garde la série : activeWeeks et needed inchangés, missing vide', async () => {
    const app = await appli({
      liens: [lien('CLOSE', 'CLOSE')],
      jours: [semaineActive(0, LOW, HIGH), semaineActive(1, LOW, HIGH)],
    });
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'FRIEND' });
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      effectiveLevel: 'FRIEND', grantedByMe: 'FRIEND',
      progress: { activeWeeks: 2, needed: 4, missing: [] }, eligibleFor: null,
    });
  });

  it('GET /relations/:userId sous Connaissance sert toujours la vue vide', async () => {
    const app = await appli();
    const res = await app.call('GET', `${PREFIXE}/${AUTRE}`);
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      userId: AUTRE, effectiveLevel: 'PUBLIC', grantedByMe: 'PUBLIC', since: null,
      progress: { activeWeeks: 0, needed: null, missing: [] }, eligibleFor: null,
      canRaise: false, raiseBlockedUntil: null, accessLevel: 'PUBLIC',
    });
  });
});
