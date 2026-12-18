/**
 * #22743 — L'ANCIENNETÉ et le JEU des amis, EN LOT (vue Amis v3, M / S2).
 *
 * La lecture qui sert la liste d'amis (`GET /directory/friend-requests?direction=any&status=accepted`) pose sur
 * l'AMI du lecteur `friendsSince` — toujours — et, sur `include=game`, le bloc `game` compact là où sa visibilité de
 * jeu l'ouvre. Ces témoins lisent la RÉPONSE SÉRIALISÉE (le schéma de la route retire ce qu'il ne déclare pas) ; la
 * porte de visibilité elle-même est prouvée contre `standingFor` dans `GameStandingService.compact.test.ts`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../services/EncryptionService', () => ({
  getEncryptionService: jest.fn(async () => ({ activationKeyId: async () => 'server-key' })),
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logWarn: jest.fn() }));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn(async (args: { op: () => unknown }) => args.op()),
}));
jest.mock('../../../../services/engagement/EngagementService', () => ({
  EngagementService: jest.fn().mockImplementation(() => ({ recordActivity: jest.fn(async () => undefined) })),
}));
jest.mock('../../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../../services/CacheStore') as object),
  getCacheStore: () => ({ del: async () => undefined }),
}));
jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: async () => new Map() }),
}));

const mockCompactForMany = jest.fn<(params: { viewer: unknown; targetIds: readonly string[] }) => Promise<Map<string, unknown>>>();
jest.mock('../../../../services/game/GameStandingService', () => ({
  GameStandingService: jest.fn().mockImplementation(() => ({ compactForMany: mockCompactForMany })),
}));

import { friendGameCompactSchema } from '@meeshy/shared/types/game';
import { friendListPartyExtrasSchema } from '@meeshy/shared/types/friends-v3';
import { levelTierKey } from '@meeshy/shared/utils/game/levels';
import { directoryFriendRequestsRoutes } from '../../../../routes/directory/friend-requests';
import {
  AUTRE, DAY, MOI, NOW, PARTIE, TIERS, buildRelationApp, demande, freezeClock, thawClock,
  type AppOptions, type TestApp,
} from '../../../helpers/relation-app';

const PREFIXE = '/api/v1/directory';
const AMIS = 'direction=any&status=accepted';

const ilYA = (jours: number): Date => new Date(NOW.getTime() - jours * DAY);

const acceptee = (id: string, senderId: string, receiverId: string, accepteeIlYA: number, extra: Record<string, unknown> = {}) =>
  demande(id, 'accepted', senderId, receiverId, {
    createdAt: ilYA(accepteeIlYA + 2), updatedAt: ilYA(accepteeIlYA), respondedAt: ilYA(accepteeIlYA),
    sender: PARTIE(senderId), receiver: PARTIE(receiverId), ...extra,
  });

const F1 = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const F2 = 'aaaaaaaaaaaaaaaaaaaaaaa2';
const F3 = 'aaaaaaaaaaaaaaaaaaaaaaa3';

const JEU_AMI = { level: 14, tier: levelTierKey(14), rank: 'voix', division: 2, mythicSeat: null };
const JEU_PROCHE = { level: 60, tier: levelTierKey(60), rank: 'mythe', division: null, mythicSeat: { number: 7, edition: 1 }, glory: 1_450_000 };

const ouvrir = (options: AppOptions): Promise<TestApp> =>
  buildRelationApp(async (a) => { await a.register(directoryFriendRequestsRoutes, { prefix: PREFIXE }); }, options);

const lister = async (options: AppOptions, requete: string, as: string = MOI) => {
  const app = await ouvrir(options);
  const res = await app.call('GET', `${PREFIXE}/friend-requests?${requete}`, undefined, as);
  await app.close();
  return res;
};

const parId = (body: { data: Array<Record<string, any>> }) => new Map(body.data.map((d) => [d.id as string, d]));

beforeEach(() => {
  freezeClock(NOW);
  mockCompactForMany.mockReset();
  mockCompactForMany.mockResolvedValue(new Map());
});
afterEach(() => thawClock());

describe('#22743 — friendsSince : depuis quand on est amis', () => {
  it('est posé sur l’AMI du lecteur, que le lecteur ait envoyé ou reçu la demande — jamais sur lui-même', async () => {
    const options = { demandes: [acceptee(F1, MOI, AUTRE, 300), acceptee(F2, TIERS, MOI, 12)] };

    const { status, body } = await lister(options, AMIS);
    const lignes = parId(body);

    expect(status).toBe(200);
    expect(lignes.get(F1)?.receiver.friendsSince).toBe(ilYA(300).toISOString());
    expect(lignes.get(F1)?.sender).not.toHaveProperty('friendsSince');
    expect(lignes.get(F2)?.sender.friendsSince).toBe(ilYA(12).toISOString());
    expect(lignes.get(F2)?.receiver).not.toHaveProperty('friendsSince');
  });

  it('est la date de la plus ANCIENNE demande acceptée de la paire, la même sur chacune de ses lignes', async () => {
    const options = { demandes: [acceptee(F1, MOI, AUTRE, 300), acceptee(F2, AUTRE, MOI, 20, { targetLevel: 'CLOSE' })] };

    const lignes = parId((await lister(options, AMIS)).body);

    expect(lignes.get(F1)?.receiver.friendsSince).toBe(ilYA(300).toISOString());
    expect(lignes.get(F2)?.sender.friendsSince).toBe(ilYA(300).toISOString());
  });

  it('se lit sur updatedAt quand la demande n’a pas de date de réponse (lignes anciennes)', async () => {
    const options = { demandes: [acceptee(F1, MOI, AUTRE, 90, { respondedAt: null })] };

    const [ligne] = (await lister(options, AMIS)).body.data;

    expect(ligne.receiver.friendsSince).toBe(ilYA(90).toISOString());
  });

  it('est servi sans rien demander : un ancien client lit la même liste, avec une clé de plus', async () => {
    const options = { demandes: [acceptee(F1, MOI, AUTRE, 300)] };

    const [ligne] = (await lister(options, AMIS)).body.data;

    expect(ligne).toMatchObject({ id: F1, status: 'accepted', senderId: MOI, receiverId: AUTRE });
    expect(ligne.receiver).toMatchObject({ id: AUTRE, username: expect.any(String), friendsSince: ilYA(300).toISOString() });
    expect(mockCompactForMany).not.toHaveBeenCalled();
  });

  it('n’est pas posé sur une demande qui attend : on n’est pas encore amis', async () => {
    const options = { demandes: [demande(F1, 'pending', MOI, AUTRE, { sender: PARTIE(MOI), receiver: PARTIE(AUTRE) })] };

    const [ligne] = (await lister(options, 'direction=sent&status=pending')).body.data;

    expect(ligne.receiver).not.toHaveProperty('friendsSince');
    expect(ligne.sender).not.toHaveProperty('friendsSince');
  });

  it('une lecture des dates qui échoue ne casse pas la liste : la clé est absente', async () => {
    const app = await ouvrir({ demandes: [acceptee(F1, MOI, AUTRE, 300)] });
    const lire = app.prisma.friendRequest.findMany as (...args: unknown[]) => Promise<unknown>;
    // La première lecture est la page ; la seconde, celle des dates d'amitié.
    let lectures = 0;
    (app.prisma.friendRequest as Record<string, unknown>).findMany = (...args: unknown[]) =>
      ++lectures === 2 ? Promise.reject(new Error('read failed')) : lire(...args);

    const { status, body } = await app.call('GET', `${PREFIXE}/friend-requests?${AMIS}`, undefined, MOI);
    await app.close();

    expect(status).toBe(200);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].receiver).not.toHaveProperty('friendsSince');
  });
});

describe('#22743 — game : le jeu compact des amis, sur include=game', () => {
  const deuxAmis = { demandes: [acceptee(F1, MOI, AUTRE, 300), acceptee(F2, TIERS, MOI, 12)] };

  it('n’est ni lu ni servi sans include=game', async () => {
    mockCompactForMany.mockResolvedValue(new Map([[AUTRE, JEU_AMI]]));

    const lignes = parId((await lister(deuxAmis, AMIS)).body);

    expect(mockCompactForMany).not.toHaveBeenCalled();
    expect(lignes.get(F1)?.receiver).not.toHaveProperty('game');
  });

  it('est lu en UN appel pour tous les amis de la page, avec le lecteur de la requête', async () => {
    await lister(deuxAmis, `${AMIS}&include=game`);

    expect(mockCompactForMany).toHaveBeenCalledTimes(1);
    const [{ viewer, targetIds }] = mockCompactForMany.mock.calls[0]!;
    expect(viewer).toEqual({ userId: MOI, role: 'USER' });
    expect([...targetIds].sort()).toEqual([AUTRE, TIERS].sort());
  });

  it('est posé sur l’ami dont le jeu s’ouvre au lecteur, et ABSENT pour celui qui ne l’ouvre pas', async () => {
    mockCompactForMany.mockResolvedValue(new Map([[AUTRE, JEU_AMI]]));

    const lignes = parId((await lister(deuxAmis, `${AMIS}&include=game`)).body);

    expect(lignes.get(F1)?.receiver.game).toEqual(JEU_AMI);
    expect(lignes.get(F1)?.sender).not.toHaveProperty('game');
    expect(lignes.get(F2)?.sender).not.toHaveProperty('game');
    expect(lignes.get(F2)?.sender.friendsSince).toBe(ilYA(12).toISOString());
  });

  it('sert tel quel un bloc que le contrat partagé accepte : Gloire et place du Mythe comprises', async () => {
    mockCompactForMany.mockResolvedValue(new Map([[AUTRE, JEU_AMI], [TIERS, JEU_PROCHE]]));

    const lignes = parId((await lister(deuxAmis, `${AMIS}&include=game`)).body);
    const [ami, proche] = [lignes.get(F1)?.receiver.game, lignes.get(F2)?.sender.game];

    expect(ami).toEqual(JEU_AMI);
    expect(ami).not.toHaveProperty('glory');
    expect(proche).toEqual(JEU_PROCHE);
    for (const bloc of [ami, proche]) expect(friendGameCompactSchema.strict().safeParse(bloc).success).toBe(true);
    expect(friendListPartyExtrasSchema.parse(lignes.get(F1)?.receiver)).toEqual({ friendsSince: ilYA(300).toISOString(), game: JEU_AMI });
    expect(friendListPartyExtrasSchema.parse(lignes.get(F2)?.sender)).toEqual({ friendsSince: ilYA(12).toISOString(), game: JEU_PROCHE });
  });

  it('ignore un mot inconnu et lit `game` au milieu d’une liste', async () => {
    mockCompactForMany.mockResolvedValue(new Map([[AUTRE, JEU_AMI]]));

    const lignes = parId((await lister(deuxAmis, `${AMIS}&include=${encodeURIComponent('presence, game ,autre')}`)).body);

    expect(lignes.get(F1)?.receiver.game).toEqual(JEU_AMI);
  });

  it('ne lit aucun jeu pour une page sans ami : demandes en attente', async () => {
    const options = { demandes: [demande(F1, 'pending', AUTRE, MOI, { sender: PARTIE(AUTRE), receiver: PARTIE(MOI) })] };

    const [ligne] = (await lister(options, 'direction=received&status=pending&include=game')).body.data;

    expect(mockCompactForMany).not.toHaveBeenCalled();
    expect(ligne.sender).not.toHaveProperty('game');
  });

  it('une lecture du jeu qui échoue ne casse pas la liste : le bloc est absent, l’ancienneté reste', async () => {
    mockCompactForMany.mockRejectedValue(new Error('game store down'));

    const { status, body } = await lister(deuxAmis, `${AMIS}&include=game`);
    const lignes = parId(body);

    expect(status).toBe(200);
    expect(lignes.get(F1)?.receiver).not.toHaveProperty('game');
    expect(lignes.get(F1)?.receiver.friendsSince).toBe(ilYA(300).toISOString());
  });
});
