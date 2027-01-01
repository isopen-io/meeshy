/**
 * #14684 — « Ne pas recréer ce lien » sur une Connaissance automatique retirée :
 * la route pose et lève la sortie du seul côté de l'appelant, en silence (RG-07),
 * et le détail `GET /relations/:userId` la sert à celui-là seul.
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
jest.mock('../../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../../services/CacheStore') as object),
  getCacheStore: () => ({ del: async () => undefined }),
}));

import { relationsRoutes } from '../../../../routes/relations';
import { relationsLevelRoutes } from '../../../../routes/relations/level';
import { AUTRE, MOI, NOW, buildRelationApp, freezeClock, lien, thawClock, type AppOptions } from '../../../helpers/relation-app';

const PREFIXE = '/api/v1/relations';
const LOW = MOI < AUTRE ? MOI : AUTRE;
const HIGH = MOI < AUTRE ? AUTRE : MOI;
const AT = new Date(NOW.getTime() - 11 * 86_400_000);

/** PUBLIC/PUBLIC, né d'une Connaissance automatique puis retiré sans rien graver. */
const withdrawnAuto = () =>
  lien('PUBLIC', 'PUBLIC', {
    origin: 'auto-acquaintance',
    transitions: [
      { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: AT, cause: 'auto-acquaintance' },
      { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: AT, cause: 'auto-acquaintance' },
    ],
  });

const appli = (options: AppOptions = {}) =>
  buildRelationApp(async (a) => {
    await a.register(relationsRoutes, { prefix: PREFIXE });
    await a.register(relationsLevelRoutes, { prefix: PREFIXE });
  }, options);

beforeEach(() => freezeClock(NOW));
afterEach(() => thawClock());

describe('#14684 — POST /relations/:userId/auto-acquaintance-exit', () => {
  it('poser répond 200, grave la sortie de mon côté seul, sans émettre ni notifier', async () => {
    const app = await appli({ liens: [withdrawnAuto()] });
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/auto-acquaintance-exit`, { exit: true });
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ userId: AUTRE, effectiveLevel: 'PUBLIC', autoExit: true, autoExitAvailable: true });
    const [row] = app.store.relations();
    expect(row).toMatchObject({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC' });
    expect(row.transitions).toEqual([
      { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: AT, cause: 'auto-acquaintance' },
      { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: AT, cause: 'auto-acquaintance' },
      { actorId: MOI, from: 'PUBLIC', to: 'PUBLIC', at: NOW, cause: 'no-recreate' },
    ]);
    expect(app.emissions).toEqual([]);
    expect(Object.values(app.notifier).flatMap((fn) => fn.mock.calls)).toEqual([]);
  });

  it('lever par le même geste répond 200 et rend autoExit faux', async () => {
    const app = await appli({ liens: [withdrawnAuto()] });
    await app.call('POST', `${PREFIXE}/${AUTRE}/auto-acquaintance-exit`, { exit: true });
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/auto-acquaintance-exit`, { exit: false });
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ userId: AUTRE, effectiveLevel: 'PUBLIC', autoExit: false, autoExitAvailable: true });
    expect(app.store.relations()[0].transitions).toEqual([
      { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: AT, cause: 'auto-acquaintance' },
      { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: AT, cause: 'auto-acquaintance' },
    ]);
    expect(app.emissions).toEqual([]);
  });

  it.each([{ exit: 'yes' }, { exit: 1 }, { exit: null }, {}])('un corps illisible %s répond 400 sans graver', async (body) => {
    const app = await appli({ liens: [withdrawnAuto()] });
    const before = app.store.relations();
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/auto-acquaintance-exit`, body);
    await app.close();

    expect(res.status).toBe(400);
    expect(app.store.relations()).toEqual(before);
  });

  it('soi-même répond 400', async () => {
    const app = await appli({ liens: [withdrawnAuto()] });
    const res = await app.call('POST', `${PREFIXE}/${MOI}/auto-acquaintance-exit`, { exit: true });
    await app.close();

    expect(res.status).toBe(400);
  });

  it('un identifiant invalide répond 400', async () => {
    const app = await appli({ liens: [withdrawnAuto()] });
    const res = await app.call('POST', `${PREFIXE}/pas-un-id/auto-acquaintance-exit`, { exit: true });
    await app.close();

    expect(res.status).toBe(400);
  });

  it('sans jamais-automatique, 200 sans gravure : la sortie ne s’offre qu’à un lien né automatique', async () => {
    const app = await appli({ liens: [lien('PUBLIC', 'PUBLIC')] });
    const before = app.store.relations();
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/auto-acquaintance-exit`, { exit: true });
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ autoExit: false, autoExitAvailable: false });
    expect(app.store.relations()).toEqual(before);
  });
});

describe('#14684 — le détail sert la sortie à celui-là seul', () => {
  it('avant tout geste : autoExit faux, autoExitAvailable vrai sur un lien automatique retiré', async () => {
    const app = await appli({ liens: [withdrawnAuto()] });
    const res = await app.call('GET', `${PREFIXE}/${AUTRE}`);
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ effectiveLevel: 'PUBLIC', autoExit: false, autoExitAvailable: true });
  });

  it('ma sortie posée ne se lit pas chez l’autre', async () => {
    const app = await appli({ liens: [withdrawnAuto()] });
    await app.call('POST', `${PREFIXE}/${AUTRE}/auto-acquaintance-exit`, { exit: true });
    const moi = await app.call('GET', `${PREFIXE}/${AUTRE}`);
    const autre = await app.call('GET', `${PREFIXE}/${MOI}`, undefined, AUTRE);
    await app.close();

    expect(moi.body.data).toMatchObject({ autoExit: true, autoExitAvailable: true });
    expect(autre.body.data).toMatchObject({ autoExit: false, autoExitAvailable: true });
  });

  it('au-dessus de PUBLIC, la bascule n’est pas offerte', async () => {
    const app = await appli({ liens: [lien('ACQUAINTANCE', 'ACQUAINTANCE')] });
    const res = await app.call('GET', `${PREFIXE}/${AUTRE}`);
    await app.close();

    expect(res.body.data).toMatchObject({ effectiveLevel: 'ACQUAINTANCE', autoExit: false, autoExitAvailable: false });
  });
});
