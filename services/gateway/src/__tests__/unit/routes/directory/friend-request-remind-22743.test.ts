/**
 * #22743 — RELANCER une demande d'ami (vue Amis v3, O1 / S1) : `POST /directory/friend-requests/:id/remind`.
 *
 * Le geste est à l'émetteur d'une demande qu'il lit « en attente ». La règle (24 h après le dernier envoi, trois
 * relances) est la loi partagée ; ces témoins lisent la RÉPONSE SÉRIALISÉE, l'état en base et ce qui part au
 * destinataire — jamais la clause envoyée.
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

const mockHits: string[] = [];
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: (config: { keyPrefix: string }) => ({ middleware: () => async () => { mockHits.push(config.keyPrefix); } }),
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

import {
  FRIEND_REQUEST_MAX_REMINDS,
  FRIEND_REQUEST_REMIND_EXHAUSTED,
  FRIEND_REQUEST_REMIND_INTERVAL_HOURS,
  FRIEND_REQUEST_REMIND_TOO_SOON,
} from '@meeshy/shared/utils/friend-request-remind';
import { friendRequestRemindFieldsSchema, friendRequestRemindRefusalResponseSchema } from '@meeshy/shared/types/friends-v3';
import { directoryFriendRequestsRoutes } from '../../../../routes/directory/friend-requests';
import {
  AUTRE, MOI, NOW, PARTIE, TIERS, buildRelationApp, demande, freezeClock, thawClock,
  type AppOptions, type TestApp,
} from '../../../helpers/relation-app';

const PREFIXE = '/api/v1/directory';
const FR = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const HOUR = 3_600_000;
const INTERVAL = FRIEND_REQUEST_REMIND_INTERVAL_HOURS * HOUR;

const ilYA = (heures: number): Date => new Date(NOW.getTime() - heures * HOUR);
const dans = (heures: number): string => new Date(NOW.getTime() + heures * HOUR).toISOString();

/**
 * Une demande de MOI à AUTRE, avec ses deux parties (la liste les sert). `respondedAt` est nul tant que personne n'a
 * répondu, comme Prisma le rend d'une colonne optionnelle.
 */
const envoyee = (status: string, creeeIlYA: number, extra: Record<string, unknown> = {}) =>
  demande(FR, status, MOI, AUTRE, {
    createdAt: ilYA(creeeIlYA), updatedAt: ilYA(creeeIlYA), respondedAt: null, sender: PARTIE(MOI), receiver: PARTIE(AUTRE), ...extra,
  });

const ouvrir = (options: AppOptions): Promise<TestApp> =>
  buildRelationApp(async (a) => { await a.register(directoryFriendRequestsRoutes, { prefix: PREFIXE }); }, options);

const relancer = (app: TestApp, as: string = MOI, id: string = FR) => app.call('POST', `${PREFIXE}/friend-requests/${id}/remind`, {}, as);

const ligne = (app: TestApp) => app.store.friendRequests().find((row) => row.id === FR);

beforeEach(() => { freezeClock(NOW); mockHits.length = 0; });
afterEach(() => thawClock());

describe('#22743 — relancer une demande en attente', () => {
  it('écrit la relance, la sert à l’émetteur et prévient de nouveau le destinataire par le circuit de la demande', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 30)] });

    const { status, body } = await relancer(app);
    await app.close();

    expect(status).toBe(200);
    expect(body.data).toMatchObject({
      id: FR, status: 'pending', senderId: MOI, receiverId: AUTRE,
      remindedAt: NOW.toISOString(), remindCount: 1, nextRemindAt: dans(FRIEND_REQUEST_REMIND_INTERVAL_HOURS),
    });
    expect(ligne(app)).toMatchObject({ status: 'pending', remindedAt: NOW, remindCount: 1 });
    expect(friendRequestRemindFieldsSchema.strict().safeParse({ remindedAt: body.data.remindedAt, remindCount: body.data.remindCount, nextRemindAt: body.data.nextRemindAt }).success).toBe(true);

    expect(app.notifier.retractFriendRequestNotifications).toHaveBeenCalledWith(AUTRE, FR);
    expect(app.notifier.createFriendRequestNotification).toHaveBeenCalledTimes(1);
    expect(app.notifier.createFriendRequestNotification).toHaveBeenCalledWith({ recipientUserId: AUTRE, requesterId: MOI, friendRequestId: FR });
    expect(app.notifier.emitFriendRequestNew).toHaveBeenCalledWith({ receiverId: AUTRE, friendRequestId: FR, senderId: MOI });
    const ordre = [app.notifier.retractFriendRequestNotifications, app.notifier.createFriendRequestNotification].map((fn) => fn.mock.invocationCallOrder[0]);
    expect(ordre[0]).toBeLessThan(ordre[1]!);
  });

  it('relance d’une ligne CLOSE : les deux annonces portent CLOSE (#14044)', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 30, { targetLevel: 'CLOSE' })] });

    const { status } = await relancer(app);
    await app.close();

    expect(status).toBe(200);
    expect(app.notifier.createFriendRequestNotification).toHaveBeenCalledWith(
      expect.objectContaining({ recipientUserId: AUTRE, requesterId: MOI, friendRequestId: FR, targetLevel: 'CLOSE' }),
    );
    expect(app.notifier.emitFriendRequestNew).toHaveBeenCalledWith(
      expect.objectContaining({ receiverId: AUTRE, senderId: MOI, friendRequestId: FR, targetLevel: 'CLOSE' }),
    );
  });

  it('relance 24 h pile après l’envoi, pas une minute avant', async () => {
    const tot = await ouvrir({ demandes: [envoyee('pending', FRIEND_REQUEST_REMIND_INTERVAL_HOURS - 1 / 60)] });
    const pile = await ouvrir({ demandes: [envoyee('pending', FRIEND_REQUEST_REMIND_INTERVAL_HOURS)] });

    expect((await relancer(tot)).status).toBe(409);
    expect((await relancer(pile)).status).toBe(200);
    await Promise.all([tot.close(), pile.close()]);
  });

  it.each([
    ['sans le champ (ligne d’avant la relance)', {}],
    ['à null', { remindCount: null, remindedAt: null }],
    ['à zéro', { remindCount: 0 }],
  ])('part de zéro sur une ligne dont le compte est %s', async (_nom, extra) => {
    const app = await ouvrir({ demandes: [envoyee('pending', 48, extra)] });

    const { status, body } = await relancer(app);
    await app.close();

    expect(status).toBe(200);
    expect(body.data.remindCount).toBe(1);
    expect(ligne(app)?.remindCount).toBe(1);
  });

  it('passe par le limiteur de débit des gestes de la famille', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 30)] });
    await relancer(app);
    await app.close();

    expect(mockHits).toEqual(['dir:fr:act:u']);
  });

  it('s’arrête à trois relances : la quatrième est refusée, sans prochaine fois', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 24)] });
    const statuts: number[] = [];

    for (let relance = 0; relance < FRIEND_REQUEST_MAX_REMINDS; relance++) {
      freezeClock(new Date(NOW.getTime() + relance * INTERVAL));
      statuts.push((await relancer(app)).status);
    }
    freezeClock(new Date(NOW.getTime() + 30 * 24 * HOUR));
    const quatrieme = await relancer(app);
    await app.close();

    expect(statuts).toEqual([200, 200, 200]);
    expect(quatrieme.status).toBe(409);
    expect(quatrieme.body).toMatchObject({ success: false, code: FRIEND_REQUEST_REMIND_EXHAUSTED, nextRemindAt: null });
    expect(friendRequestRemindRefusalResponseSchema.safeParse(quatrieme.body).success).toBe(true);
    expect(ligne(app)?.remindCount).toBe(FRIEND_REQUEST_MAX_REMINDS);
    expect(app.notifier.createFriendRequestNotification).toHaveBeenCalledTimes(FRIEND_REQUEST_MAX_REMINDS);
  });
});

describe('#22743 — une relance trop tôt', () => {
  it('est refusée par une erreur typée qui porte nextRemindAt, et n’écrit ni ne prévient', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 2)] });

    const { status, body } = await relancer(app);
    await app.close();

    expect(status).toBe(409);
    expect(body).toMatchObject({ success: false, code: FRIEND_REQUEST_REMIND_TOO_SOON, nextRemindAt: dans(FRIEND_REQUEST_REMIND_INTERVAL_HOURS - 2) });
    expect(friendRequestRemindRefusalResponseSchema.safeParse(body).success).toBe(true);
    expect(ligne(app)).not.toHaveProperty('remindedAt');
    expect(app.notifier.createFriendRequestNotification).not.toHaveBeenCalled();
    expect(app.notifier.emitFriendRequestNew).not.toHaveBeenCalled();
    expect(app.notifier.retractFriendRequestNotifications).not.toHaveBeenCalled();
  });

  it('compte les 24 h depuis la DERNIÈRE relance, pas depuis la création', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 200, { remindedAt: ilYA(5), remindCount: 1 })] });

    const { status, body } = await relancer(app);
    await app.close();

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: FRIEND_REQUEST_REMIND_TOO_SOON, nextRemindAt: dans(FRIEND_REQUEST_REMIND_INTERVAL_HOURS - 5) });
    expect(ligne(app)?.remindCount).toBe(1);
  });

  it('deux relances parties ensemble n’en écrivent qu’une : la seconde reçoit le refus de la loi', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 30)] });

    const reponses = await Promise.all([relancer(app), relancer(app)]);
    await app.close();

    expect(reponses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(reponses.find((r) => r.status === 409)?.body).toMatchObject({ code: FRIEND_REQUEST_REMIND_TOO_SOON, nextRemindAt: dans(FRIEND_REQUEST_REMIND_INTERVAL_HOURS) });
    expect(ligne(app)?.remindCount).toBe(1);
    expect(app.notifier.createFriendRequestNotification).toHaveBeenCalledTimes(1);
  });
});

describe('#22743 — qui peut relancer quoi', () => {
  it.each([
    ['le destinataire', AUTRE, FR, 'pending'],
    ['un tiers', TIERS, FR, 'pending'],
    ['l’émetteur d’une demande acceptée', MOI, FR, 'accepted'],
    ['l’émetteur d’une demande inconnue', MOI, 'bbbbbbbbbbbbbbbbbbbbbbbb', 'pending'],
    ['l’émetteur d’un identifiant malformé', MOI, 'pas-un-identifiant', 'pending'],
  ])('%s reçoit 404, sans rien écrire ni annoncer', async (_nom, acteur, id, statut) => {
    const app = await ouvrir({ demandes: [envoyee(statut, 48, statut === 'accepted' ? { respondedAt: ilYA(40) } : {})] });

    const { status, body } = await relancer(app, acteur, id);
    await app.close();

    expect(status).toBe(404);
    expect(body).not.toHaveProperty('nextRemindAt');
    expect(ligne(app)).not.toHaveProperty('remindCount');
    expect(app.notifier.createFriendRequestNotification).not.toHaveBeenCalled();
    expect(app.notifier.emitFriendRequestNew).not.toHaveBeenCalled();
  });

  it('entre deux comptes qui se sont bloqués, la demande ne se relance pas : 404', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 48)], bloques: [MOI] });

    const { status } = await relancer(app);
    await app.close();

    expect(status).toBe(404);
    expect(ligne(app)).not.toHaveProperty('remindCount');
    expect(app.notifier.createFriendRequestNotification).not.toHaveBeenCalled();
  });

  it('un destinataire qui a désactivé son compte n’est pas prévenu : la relance est enregistrée, sans annonce', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 48)], comptes: { [AUTRE]: { deactivatedAt: ilYA(10) } } });

    const { status, body } = await relancer(app);
    await app.close();

    expect(status).toBe(200);
    expect(body.data.remindCount).toBe(1);
    expect(app.notifier.createFriendRequestNotification).not.toHaveBeenCalled();
    expect(app.notifier.emitFriendRequestNew).not.toHaveBeenCalled();
  });
});

describe('#22743 — une demande refusée se relance en silence (RG-07)', () => {
  const refusee = () => envoyee('rejected', 48, { respondedAt: ilYA(40), updatedAt: ilYA(40) });

  it('rend à l’émetteur exactement la réponse d’une demande qui attend', async () => {
    const enAttente = await ouvrir({ demandes: [envoyee('pending', 48)] });
    const silencieuse = await ouvrir({ demandes: [refusee()] });

    const attendue = await relancer(enAttente);
    const servie = await relancer(silencieuse);
    await Promise.all([enAttente.close(), silencieuse.close()]);

    expect(servie.status).toBe(200);
    expect(servie.body).toEqual(attendue.body);
    expect(servie.body.data).toMatchObject({ status: 'pending', respondedAt: null, remindCount: 1, remindedAt: NOW.toISOString(), updatedAt: NOW.toISOString() });
  });

  it('ne dérange pas celui qui a refusé : aucune notification, aucun événement, et sa ligne garde sa date', async () => {
    const app = await ouvrir({ demandes: [refusee()] });

    await relancer(app);
    const refus = await app.call('GET', `${PREFIXE}/friend-requests?direction=received&status=rejected`, undefined, AUTRE);
    await app.close();

    expect(app.notifier.createFriendRequestNotification).not.toHaveBeenCalled();
    expect(app.notifier.emitFriendRequestNew).not.toHaveBeenCalled();
    expect(app.notifier.retractFriendRequestNotifications).not.toHaveBeenCalled();
    expect(app.emissions).toEqual([]);
    expect(ligne(app)).toMatchObject({ status: 'rejected', remindCount: 1, updatedAt: ilYA(40) });
    const [lue] = refus.body.data;
    expect(lue).toMatchObject({ id: FR, status: 'rejected' });
    for (const cle of ['remindedAt', 'remindCount', 'nextRemindAt']) expect(lue).not.toHaveProperty(cle);
  });

  it('applique la même règle : trop tôt, le refus porte nextRemindAt comme pour une demande qui attend', async () => {
    const app = await ouvrir({ demandes: [envoyee('rejected', 3, { respondedAt: ilYA(1), updatedAt: ilYA(1) })] });

    const { status, body } = await relancer(app);
    await app.close();

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: FRIEND_REQUEST_REMIND_TOO_SOON, nextRemindAt: dans(FRIEND_REQUEST_REMIND_INTERVAL_HOURS - 3) });
  });
});

describe('#22743 — une annonce qui échoue défait la relance', () => {
  it('rend 500 et remet la ligne dans son état d’avant : la relance n’est pas perdue pour l’émetteur', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 200, { remindedAt: ilYA(50), remindCount: 1, updatedAt: ilYA(50) })] });
    app.notifier.createFriendRequestNotification.mockRejectedValueOnce(new Error('push store down') as never);

    const premiere = await relancer(app);
    const seconde = await relancer(app);
    await app.close();

    expect(premiere.status).toBe(500);
    expect(app.notifier.emitFriendRequestNew).toHaveBeenCalledTimes(1);
    expect(seconde.status).toBe(200);
    expect(seconde.body.data.remindCount).toBe(2);
  });

  it('un retrait de l’ancienne notification qui échoue n’empêche pas la relance', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 30)] });
    app.notifier.retractFriendRequestNotifications.mockRejectedValueOnce(new Error('retract failed') as never);

    const { status } = await relancer(app);
    await app.close();

    expect(status).toBe(200);
    expect(app.notifier.createFriendRequestNotification).toHaveBeenCalledTimes(1);
  });
});

describe('#22743 — ce que les listes servent de la relance', () => {
  const lister = (app: TestApp, as: string, requete: string) => app.call('GET', `${PREFIXE}/friend-requests?${requete}`, undefined, as);

  it('l’émetteur lit remindedAt, remindCount et nextRemindAt sur ses demandes envoyées, relancées ou non', async () => {
    const jamais = await ouvrir({ demandes: [envoyee('pending', 2)] });
    const relancee = await ouvrir({ demandes: [envoyee('pending', 100, { remindedAt: ilYA(3), remindCount: 2 })] });
    const auPlafond = await ouvrir({ demandes: [envoyee('pending', 400, { remindedAt: ilYA(90), remindCount: 3 })] });

    const [a, b, c] = await Promise.all([jamais, relancee, auPlafond].map((app) => lister(app, MOI, 'direction=sent&status=pending')));
    await Promise.all([jamais.close(), relancee.close(), auPlafond.close()]);

    expect(a.body.data[0]).toMatchObject({ remindedAt: null, remindCount: 0, nextRemindAt: dans(FRIEND_REQUEST_REMIND_INTERVAL_HOURS - 2) });
    expect(b.body.data[0]).toMatchObject({ remindedAt: ilYA(3).toISOString(), remindCount: 2, nextRemindAt: dans(FRIEND_REQUEST_REMIND_INTERVAL_HOURS - 3) });
    expect(c.body.data[0]).toMatchObject({ remindedAt: ilYA(90).toISOString(), remindCount: 3, nextRemindAt: null });
  });

  it('le destinataire lit remindedAt seul : la date à laquelle la demande remonte dans « À répondre »', async () => {
    const app = await ouvrir({ demandes: [envoyee('pending', 100, { remindedAt: ilYA(3), remindCount: 2 })] });

    const recues = await lister(app, AUTRE, 'direction=received&status=pending');
    await app.close();

    const [lue] = recues.body.data;
    expect(lue.remindedAt).toBe(ilYA(3).toISOString());
    expect(lue).not.toHaveProperty('remindCount');
    expect(lue).not.toHaveProperty('nextRemindAt');
  });

  it('une demande acceptée ne porte aucune des trois clés, même relancée avant d’être acceptée', async () => {
    const app = await ouvrir({ demandes: [envoyee('accepted', 100, { remindedAt: ilYA(60), remindCount: 1, respondedAt: ilYA(50) })] });

    const amis = await lister(app, MOI, 'direction=any&status=accepted');
    await app.close();

    const [lue] = amis.body.data;
    expect(lue.id).toBe(FR);
    for (const cle of ['remindedAt', 'remindCount', 'nextRemindAt']) expect(lue).not.toHaveProperty(cle);
  });
});
