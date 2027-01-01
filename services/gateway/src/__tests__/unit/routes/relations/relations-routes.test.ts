/**
 * #13933 — lire ses cercles, baisser ou sortir en silence.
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
import {
  AUTRE, DAY, MOI, NOW, TIERS, buildRelationApp, demande, freezeClock, lien, semaineActive, thawClock,
  type AppOptions,
} from '../../../helpers/relation-app';

const LOW = MOI < AUTRE ? MOI : AUTRE;
const HIGH = MOI < AUTRE ? AUTRE : MOI;
const PREFIXE = '/api/v1/relations';

const appli = (options: AppOptions = {}) => buildRelationApp(async (a) => { await a.register(relationsRoutes, { prefix: PREFIXE }); await a.register(relationsLevelRoutes, { prefix: PREFIXE }); }, options);
const cooldownOf = (row: Record<string, unknown> | undefined, userId: string): Date | undefined =>
  (userId === LOW ? row?.cooldownLowUntil : row?.cooldownHighUntil) as Date | undefined;

beforeEach(() => freezeClock(NOW));
afterEach(() => thawClock());

describe('#13933 — GET /relations/config', () => {
  it('sert les niveaux (clé i18n, icône, sept langues), les seuils et la matrice des features', async () => {
    const app = await appli();
    const res = await app.call('GET', `${PREFIXE}/config`);
    await app.close();

    expect(res.status).toBe(200);
    const levels = res.body.data.levels as Array<{ level: string; labelKey: string; icon: string; labels: Record<string, string> }>;
    expect(levels.map((l) => l.level)).toEqual(['PUBLIC', 'COMMUNITY', 'ACQUAINTANCE', 'FRIEND', 'CLOSE', 'BLOOD']);
    expect(levels.find((l) => l.level === 'BLOOD')).toMatchObject({ labelKey: 'relation.level.BLOOD', icon: '🩸' });
    expect(Object.keys(levels[0].labels).sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'it', 'pt-BR']);
    expect(res.body.data.thresholds).toMatchObject({ cooldownDays: 30, blood: { activeWeeks: 12 }, close: { activeWeeks: 4 } });
    expect(res.body.data.features['presence.detailed']).toBe('CLOSE');
  });
});

describe('#13937 — GET /relations/config dit au lecteur si la position du Sang lui est ouverte', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('drapeau éteint : `services.bloodLocation` est faux', async () => {
    delete process.env.BLOOD_LOCATION_ENABLED;
    delete process.env.BLOOD_LOCATION_ALLOWLIST;
    const app = await appli();
    const res = await app.call('GET', `${PREFIXE}/config`);
    await app.close();

    expect(res.body.data.services.bloodLocation).toBe(false);
  });

  it('drapeau allumé : vrai pour un compte de la liste blanche, faux pour un autre', async () => {
    process.env.BLOOD_LOCATION_ENABLED = 'true';
    process.env.BLOOD_LOCATION_ALLOWLIST = MOI;
    const app = await appli();
    const moi = await app.call('GET', `${PREFIXE}/config`);
    const autre = await app.call('GET', `${PREFIXE}/config`, undefined, AUTRE);
    await app.close();

    expect(moi.body.data.services.bloodLocation).toBe(true);
    expect(autre.body.data.services.bloodLocation).toBe(false);
  });
});

describe('#13933 — GET /relations', () => {
  it('liste les liens d’au moins Connaissance, avec le niveau effectif, ce que J’accorde et la progression', async () => {
    const app = await appli({
      liens: [lien('CLOSE', 'FRIEND'), { ...lien('FRIEND', 'FRIEND'), id: 'aa0000000000000000000098', userLowId: MOI < TIERS ? MOI : TIERS, userHighId: MOI < TIERS ? TIERS : MOI }],
      jours: [semaineActive(0, LOW, HIGH), semaineActive(1, LOW, HIGH)],
    });
    const res = await app.call('GET', PREFIXE);
    await app.close();

    expect(res.status).toBe(200);
    const items = res.body.data as Array<Record<string, any>>;
    const avecAutre = items.find((i) => i.userId === AUTRE)!;
    expect(avecAutre).toMatchObject({ effectiveLevel: 'FRIEND', grantedByMe: MOI === LOW ? 'CLOSE' : 'FRIEND' });
    expect(avecAutre.progress).toMatchObject({ activeWeeks: 2, needed: 4 });
    expect(avecAutre.progress.missing).toEqual(expect.any(Array));
    expect(avecAutre.eligibleFor).toBeNull();
    expect(items.map((i) => i.userId).sort()).toEqual([AUTRE, TIERS].sort());
  });

  it('écarte les liens redevenus Public (cool-down seul) et les personnes bloquées', async () => {
    const app = await appli({
      liens: [lien('PUBLIC', 'PUBLIC', MOI === LOW ? { cooldownLowUntil: new Date(NOW.getTime() + DAY) } : { cooldownHighUntil: new Date(NOW.getTime() + DAY) })],
    });
    const res = await app.call('GET', PREFIXE);
    await app.close();

    expect(res.body.data).toEqual([]);
  });

  it('ne sert ni présence, ni nom, ni cool-down — l’état d’un refus ne fuit pas', async () => {
    const app = await appli({ liens: [lien('FRIEND', 'FRIEND', MOI === LOW ? { cooldownLowUntil: new Date(NOW.getTime() + DAY) } : { cooldownHighUntil: new Date(NOW.getTime() + DAY) })] });
    const res = await app.call('GET', PREFIXE);
    await app.close();

    const serialised = JSON.stringify(res.body);
    expect(serialised).not.toMatch(/cooldown|isOnline|lastActiveAt|username|displayName/i);
  });

  it('une baisse ne se lit jamais dans `since` : la date servie est celle d’une MONTÉE visible', async () => {
    const montee = new Date(NOW.getTime() - 40 * DAY);
    const baisse = new Date(NOW.getTime() - 20 * DAY);
    const app = await appli({
      liens: [lien('FRIEND', 'FRIEND', {
        levelSince: baisse,
        transitions: [
          { actorId: MOI, from: 'PUBLIC', to: 'FRIEND', at: montee },
          { actorId: AUTRE, from: 'PUBLIC', to: 'FRIEND', at: montee },
          { actorId: MOI, from: 'FRIEND', to: 'ACQUAINTANCE', at: new Date(NOW.getTime() - 30 * DAY) },
          { actorId: MOI, from: 'ACQUAINTANCE', to: 'FRIEND', at: baisse },
        ],
      })],
    });
    const res = await app.call('GET', PREFIXE);
    await app.close();

    expect(new Date(res.body.data[0].since).getTime()).toBe(montee.getTime());
  });

  it('une baisse « system » puis une renaissance redatent `since` : la date est celle de la renaissance, pas de la première naissance', async () => {
    const ilYa = (jours: number) => new Date(NOW.getTime() - jours * DAY);
    const app = await appli({
      liens: [lien('ACQUAINTANCE', 'ACQUAINTANCE', {
        levelSince: ilYa(5),
        transitions: [
          { actorId: MOI, from: 'PUBLIC', to: 'ACQUAINTANCE', at: ilYa(40), cause: 'auto-acquaintance' },
          { actorId: AUTRE, from: 'PUBLIC', to: 'ACQUAINTANCE', at: ilYa(40), cause: 'auto-acquaintance' },
          { actorId: MOI, from: 'ACQUAINTANCE', to: 'PUBLIC', at: ilYa(20), cause: 'system' },
          { actorId: AUTRE, from: 'ACQUAINTANCE', to: 'PUBLIC', at: ilYa(20), cause: 'system' },
          { actorId: MOI, from: 'PUBLIC', to: 'ACQUAINTANCE', at: ilYa(10), cause: 'auto-acquaintance' },
          { actorId: AUTRE, from: 'PUBLIC', to: 'ACQUAINTANCE', at: ilYa(5), cause: 'auto-acquaintance' },
        ],
      })],
    });
    const res = await app.call('GET', PREFIXE);
    await app.close();

    expect(res.body.data[0].since).toBe(ilYa(5).toISOString());
  });

  it('par acteur : une seule baisse « system » redédate `since` à la remontée de cet acteur, l’autre gardant sa première naissance', async () => {
    const ilYa = (jours: number) => new Date(NOW.getTime() - jours * DAY);
    const app = await appli({
      liens: [lien('ACQUAINTANCE', 'ACQUAINTANCE', {
        levelSince: ilYa(10),
        transitions: [
          { actorId: MOI, from: 'PUBLIC', to: 'ACQUAINTANCE', at: ilYa(40), cause: 'auto-acquaintance' },
          { actorId: AUTRE, from: 'PUBLIC', to: 'ACQUAINTANCE', at: ilYa(40), cause: 'auto-acquaintance' },
          { actorId: MOI, from: 'ACQUAINTANCE', to: 'PUBLIC', at: ilYa(20), cause: 'system' },
          { actorId: MOI, from: 'PUBLIC', to: 'ACQUAINTANCE', at: ilYa(10), cause: 'auto-acquaintance' },
        ],
      })],
    });
    const res = await app.call('GET', PREFIXE);
    await app.close();

    expect(res.body.data[0].since).toBe(ilYa(10).toISOString());
  });
});

describe('#26659 — GET /relations : une liste coupée garde d’abord les plus proches', () => {
  const COUPE = 500;
  const personne = (n: number): string => `70${String(n).padStart(22, '0')}`;
  const ilYA = (jours: number): Date => new Date(NOW.getTime() - jours * DAY);
  const lienAvec = (autre: string, niveau: string, touche: Date) => ({
    id: `aa${autre.slice(2)}`,
    userLowId: MOI < autre ? MOI : autre,
    userHighId: MOI < autre ? autre : MOI,
    grantedByLow: niveau,
    grantedByHigh: niveau,
    origin: 'request',
    levelSince: ilYA(200),
    transitions: [MOI, autre].map((actorId) => ({ actorId, from: 'PUBLIC', to: niveau, at: ilYA(200) })),
    updatedAt: touche,
  });
  const foule = (combien: number, niveau: string) => Array.from({ length: combien }, (_, n) => lienAvec(personne(n), niveau, ilYA(1)));
  const comptesDe = (combien: number) => Object.fromEntries(Array.from({ length: combien }, (_, n) => [personne(n), {}]));
  const ancien = (niveau: string, autre = AUTRE) => lienAvec(autre, niveau, ilYA(200));
  type Lien = { readonly userId: string; readonly effectiveLevel: string; readonly grantedByMe: string; readonly since: string | null };
  const lire = async (options: AppOptions): Promise<readonly Lien[]> => {
    const app = await appli(options);
    const res = await app.call('GET', PREFIXE);
    await app.close();
    expect(res.status).toBe(200);
    return res.body.data as readonly Lien[];
  };

  it('501 Connaissances récentes n’évincent ni un Sang ni un Proche anciens : chacun est servi à SON niveau, en tête', async () => {
    const servis = await lire({ liens: [...foule(501, 'ACQUAINTANCE'), ancien('CLOSE', TIERS), ancien('BLOOD')], comptes: comptesDe(501) });

    const lu = (id: string) => servis.find((l) => l.userId === id);
    expect(lu(AUTRE)).toMatchObject({ effectiveLevel: 'BLOOD', grantedByMe: 'BLOOD', since: ilYA(200).toISOString() });
    expect(lu(TIERS)).toMatchObject({ effectiveLevel: 'CLOSE', grantedByMe: 'CLOSE', since: ilYA(200).toISOString() });
    expect(servis.slice(0, 2).map((l) => l.userId)).toEqual([AUTRE, TIERS]);
  });

  it('la réponse reste bornée, chacun une seule fois : les Connaissances de trop cèdent leur place', async () => {
    const servis = await lire({ liens: [...foule(501, 'ACQUAINTANCE'), ancien('CLOSE', TIERS), ancien('BLOOD')], comptes: comptesDe(501) });

    expect(servis.length).toBe(COUPE);
    expect(new Set(servis.map((l) => l.userId)).size).toBe(COUPE);
    expect(servis.filter((l) => l.effectiveLevel === 'ACQUAINTANCE').length).toBe(COUPE - 2);
  });

  it('une foule d’Amis n’évince pas un Sang, et aucun Ami coupé ne revient sans la date de son lien', async () => {
    const servis = await lire({ liens: [...foule(501, 'FRIEND'), ancien('BLOOD')], comptes: comptesDe(501) });

    expect(servis[0]).toMatchObject({ userId: AUTRE, effectiveLevel: 'BLOOD' });
    expect(servis.length).toBe(COUPE);
    expect(servis.filter((l) => l.since === null)).toEqual([]);
  });

  it('un Ami coupé dont la demande acceptée est récente ne revient pas sans sa ligne, avec un accord qui n’est pas le mien (#26686)', async () => {
    const coupe = { ...ancien('FRIEND'), ...(MOI < AUTRE ? { grantedByLow: 'BLOOD' } : { grantedByHigh: 'BLOOD' }) };
    const acceptee = { ...demande('cc0000000000000000000001', 'accepted', AUTRE, MOI), updatedAt: NOW };
    const servis = await lire({ liens: [...foule(501, 'FRIEND'), coupe], comptes: comptesDe(501), demandes: [acceptee] });

    expect(servis.find((l) => l.userId === AUTRE)).toBeUndefined();
    expect(servis.length).toBe(COUPE);
    expect(servis.filter((l) => l.since === null)).toEqual([]);
  });

  it('des liens quittés ne prennent pas la place des liens vivants', async () => {
    const servis = await lire({ liens: [...foule(COUPE, 'PUBLIC'), ancien('ACQUAINTANCE')], comptes: comptesDe(COUPE) });

    expect(servis.map((l) => [l.userId, l.effectiveLevel])).toEqual([[AUTRE, 'ACQUAINTANCE']]);
  });

  it('un Sang bloqué, ou dont le compte est suspendu, ne revient pas par la lecture des plus proches', async () => {
    const liens = [...foule(501, 'ACQUAINTANCE'), ancien('BLOOD')];
    const bloque = await lire({ liens, comptes: comptesDe(501), bloques: [MOI] });
    const suspendu = await lire({ liens, comptes: { ...comptesDe(501), [AUTRE]: { isActive: false, deactivatedAt: NOW } } });

    expect(bloque.some((l) => l.userId === AUTRE)).toBe(false);
    expect(suspendu.some((l) => l.userId === AUTRE)).toBe(false);
  });

  it('un ami d’avant les cercles, sans ligne de lien, reste servi quand la liste est coupée', async () => {
    const servis = await lire({
      liens: foule(501, 'ACQUAINTANCE'), comptes: comptesDe(501), demandes: [demande('cc0000000000000000000001', 'accepted', AUTRE, MOI)],
    });

    expect(servis.find((l) => l.userId === AUTRE)).toMatchObject({ effectiveLevel: 'FRIEND', grantedByMe: 'FRIEND' });
  });

  it('sous la coupe, rien ne change : même ordre servi, et aucune lecture de plus en base', async () => {
    const app = await appli({ liens: [...foule(3, 'ACQUAINTANCE'), ancien('BLOOD')], comptes: comptesDe(3) });
    const relation = app.prisma.userRelation as { findMany: (args: unknown) => Promise<unknown> };
    const lectures = jest.spyOn(relation, 'findMany');
    const res = await app.call('GET', PREFIXE);
    await app.close();

    expect((res.body.data as readonly Lien[]).map((l) => l.userId)).toEqual([personne(0), personne(1), personne(2), AUTRE]);
    expect(lectures).toHaveBeenCalledTimes(2);
  });
});

describe('#13933 — POST /relations/:userId/level — baisser ou sortir', () => {
  it('baisse MON accord : le niveau effectif suit, l’accord de l’autre est intact', async () => {
    const app = await appli({ liens: [lien('CLOSE', 'CLOSE')] });
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'FRIEND' });
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ userId: AUTRE, effectiveLevel: 'FRIEND', grantedByMe: 'FRIEND' });
    const row = app.store.relations()[0];
    expect(MOI === LOW ? row.grantedByLow : row.grantedByHigh).toBe('FRIEND');
    expect(MOI === LOW ? row.grantedByHigh : row.grantedByLow).toBe('CLOSE');
  });

  it('sortir (Public) est une baisse comme une autre', async () => {
    const app = await appli({ liens: [lien('FRIEND', 'FRIEND')] });
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'PUBLIC' });
    await app.close();

    expect(res.body.data.effectiveLevel).toBe('PUBLIC');
  });

  it('est SILENCIEUX pour l’autre : aucune notification, aucun événement vers sa room (RG-07)', async () => {
    const app = await appli({ liens: [lien('CLOSE', 'CLOSE')] });
    await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'ACQUAINTANCE' });
    await app.close();

    expect(app.emissions.filter((e) => e.room !== `user:${MOI}`)).toEqual([]);
    expect(Object.values(app.notifier).flatMap((fn) => fn.mock.calls)).toEqual([]);
  });

  it('prévient MES autres appareils (#19366) : `relation:level-lowered` vers ma seule room, avec l’identifiant de l’autre', async () => {
    const app = await appli({ liens: [lien('BLOOD', 'CLOSE')] });
    await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'ACQUAINTANCE' });
    await app.close();

    expect(app.emissions).toEqual([{
      room: `user:${MOI}`,
      event: 'location:share-forgotten',
      payload: { userId: AUTRE, at: NOW.toISOString() },
    }, {
      room: `user:${MOI}`,
      event: 'relation:level-lowered',
      payload: { userId: AUTRE, grantedByMe: 'ACQUAINTANCE', effectiveLevel: 'ACQUAINTANCE', at: NOW.toISOString() },
    }]);
  });

  it('la charge ne porte que le lien : ni cool-down, ni accord de l’autre, ni nom (#19366)', async () => {
    const app = await appli({ liens: [lien('CLOSE', 'CLOSE')] });
    await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'FRIEND' });
    await app.close();

    const charges = app.emissions.filter((e) => e.event === 'relation:level-lowered').map((e) => Object.keys(e.payload as object).sort());
    expect(charges).toEqual([['at', 'effectiveLevel', 'grantedByMe', 'userId']]);
  });

  it('une montée refusée (RELATION_NOT_A_DROP) ne prévient personne (#19366)', async () => {
    const app = await appli({ liens: [lien('FRIEND', 'FRIEND')] });
    await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'CLOSE' });
    await app.close();

    expect(app.emissions).toEqual([]);
  });

  it('pose le cool-down de 30 jours sur l’AUTRE (RG-08), pas sur celui qui baisse', async () => {
    const app = await appli({ liens: [lien('CLOSE', 'CLOSE')] });
    await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'FRIEND' });
    await app.close();

    const row = app.store.relations()[0];
    expect(cooldownOf(row, AUTRE)?.getTime()).toBe(NOW.getTime() + 30 * DAY);
    expect(cooldownOf(row, MOI)).toBeUndefined();
  });

  it('grave la baisse dans l’historique, qui ne la sert jamais', async () => {
    const app = await appli({ liens: [lien('CLOSE', 'CLOSE')] });
    await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'FRIEND' });
    await app.close();

    expect(app.store.relations()[0].transitions).toEqual([{ actorId: MOI, from: 'CLOSE', to: 'FRIEND', at: NOW, cause: 'explicit' }]);
  });

  it('refuse de MONTER par cette route : 400 RELATION_NOT_A_DROP, et un niveau égal ne change rien', async () => {
    const app = await appli({ liens: [lien('FRIEND', 'FRIEND')] });
    const haut = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'CLOSE' });
    const egal = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'FRIEND' });
    await app.close();

    expect(haut.status).toBe(400);
    expect(haut.body.code).toBe('RELATION_NOT_A_DROP');
    expect(egal.status).toBe(200);
    expect(app.store.relations()[0]).toMatchObject({ grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' });
    expect(cooldownOf(app.store.relations()[0], AUTRE)).toBeUndefined();
  });

  it.each(['COMMUNITY', 'ATOM', 'nope', 3])('un niveau %s est refusé 400 RELATION_LEVEL_INVALID', async (level) => {
    const app = await appli({ liens: [lien('FRIEND', 'FRIEND')] });
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level });
    await app.close();

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RELATION_LEVEL_INVALID');
  });

  it('une baisse sous Ami retire les demandes acceptées de la paire : aucun lecteur historique de FriendRequest ne la lit encore comme une amitié', async () => {
    const app = await appli({
      liens: [lien('FRIEND', 'FRIEND')],
      demandes: [
        demande('cc0000000000000000000001', 'accepted', MOI, AUTRE),
        demande('cc0000000000000000000002', 'accepted', AUTRE, MOI, { targetLevel: 'FRIEND' }),
        demande('cc0000000000000000000003', 'accepted', MOI, TIERS),
      ],
    });
    await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'ACQUAINTANCE' });
    await app.close();

    expect(app.store.friendRequests().map((d) => d.id)).toEqual(['cc0000000000000000000003']);
  });

  it('un ami d’avant les cercles (demande acceptée, aucune ligne de lien encore) peut baisser : le lien naît à Ami puis baisse', async () => {
    const app = await appli({ demandes: [demande('cc0000000000000000000001', 'accepted', AUTRE, MOI)] });
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'ACQUAINTANCE' });
    const lu = await app.call('GET', `${PREFIXE}/${AUTRE}`);
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ effectiveLevel: 'ACQUAINTANCE', grantedByMe: 'ACQUAINTANCE' });
    expect(lu.body.data.effectiveLevel).toBe('ACQUAINTANCE');
    expect(cooldownOf(app.store.relations()[0], AUTRE)?.getTime()).toBe(NOW.getTime() + 30 * DAY);
    expect(app.store.friendRequests()).toEqual([]);
  });

  it('une baisse de Sang à Ami retire les demandes de Proche et de Sang, garde celle d’Ami', async () => {
    const app = await appli({
      liens: [lien('BLOOD', 'BLOOD')],
      demandes: [
        demande('cc0000000000000000000001', 'accepted', MOI, AUTRE, { targetLevel: 'FRIEND' }),
        demande('cc0000000000000000000002', 'accepted', AUTRE, MOI, { targetLevel: 'CLOSE' }),
        demande('cc0000000000000000000003', 'accepted', MOI, AUTRE, { targetLevel: 'BLOOD' }),
      ],
    });
    const res = await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'FRIEND' });
    await app.close();

    expect(res.body.data.effectiveLevel).toBe('FRIEND');
    expect(app.store.friendRequests().map((d) => d.id)).toEqual(['cc0000000000000000000001']);
  });

  it('la demande acceptée qui fondait le lien ne le relève pas : le lien baissé reste baissé au prochain GET', async () => {
    const app = await appli({ liens: [lien('FRIEND', 'FRIEND')] });
    await app.call('POST', `${PREFIXE}/${AUTRE}/level`, { level: 'PUBLIC' });
    const lu = await app.call('GET', `${PREFIXE}/${AUTRE}`);
    await app.close();

    expect(lu.body.data.effectiveLevel).toBe('PUBLIC');
  });
});

describe('#13933 — le plancher de version couvre toutes les routes de cercles', () => {
  it.each([
    ['GET', '', undefined],
    ['GET', '/config', undefined],
    ['GET', `/${AUTRE}`, undefined],
    ['POST', `/${AUTRE}/level`, { level: 'PUBLIC' }],
    ['POST', `/${AUTRE}/ritual`, { phase: 'start' }],
  ] as const)('%s %s : 426 UPGRADE_REQUIRED sous le plancher, le web n’est jamais bloqué', async (method, suffixe, body) => {
    process.env.MIN_APP_VERSION = '9.0.0';
    try {
      const vieux = await appli({ headers: { 'x-app-version': '1.0.0', 'x-app-platform': 'ios' }, liens: [lien('FRIEND', 'FRIEND')] });
      const web = await appli({ liens: [lien('FRIEND', 'FRIEND')] });
      const refuse = await vieux.call(method, `${PREFIXE}${suffixe}`, body);
      const passe = await web.call(method, `${PREFIXE}${suffixe}`, body);
      await vieux.close();
      await web.close();

      expect(refuse.status).toBe(426);
      expect(refuse.body.code).toBe('UPGRADE_REQUIRED');
      expect(passe.status).not.toBe(426);
    } finally {
      delete process.env.MIN_APP_VERSION;
    }
  });
});
