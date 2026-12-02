/**
 * LES ROUTES DU DÉFI DE GROUPE (#21062) — route → service → base : seule la base est un faux. Chaque réponse passe
 * le vrai sérialiseur puis le schéma PARTAGÉ du contrat ; l'utilisateur est toujours celui de l'authentification.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import {
  gameGroupChallengeChoosePath,
  gameGroupChallengeWeekPath,
  groupChallengeWeekResponseSchema,
} from '@meeshy/shared/types/game';
import { fakeGameDb, seedUser, USER, OTHER, type FakeGameDb } from '../../../../services/game/__tests__/fakeGameDb';
import { meGameRoutes } from '../../../../routes/me/game';

jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));
jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }), error: jest.fn() },
}));
jest.mock('../../../../services/preferences/privacy-cache', () => ({
  loadPrivacyPreferencesCached: async (_prisma: unknown, ids: string[]) => new Map(ids.map((id) => [id, {}])),
}));

const CONV = '68b000000000000000000001';
const THIRD = '68a000000000000000000003';
const OUTSIDER = '68a000000000000000000009';

const seedGroup = (db: FakeGameDb): void => {
  for (const id of [USER, OTHER, THIRD]) if (!db.user.rows.some((u) => u.id === id)) seedUser(db, {}, id);
  db.conversation.rows.push({ id: CONV, type: 'group', isActive: true, encryptionMode: null });
  for (const [index, userId] of [USER, OTHER, THIRD].entries()) {
    db.participant.rows.push({ id: `p-${index}`, conversationId: CONV, userId, isActive: true, bannedAt: null });
  }
};

async function buildApp(db: FakeGameDb, userId: string | null = USER) {
  const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', db.prisma as never);
  app.decorate('socketIOHandler', { io: { to: () => ({ emit: () => undefined }) } } as never);
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as unknown as Record<string, unknown>).auth = userId ? { userId, isAuthenticated: true } : undefined;
    (req as unknown as Record<string, unknown>).authContext = userId
      ? { type: 'user', isAuthenticated: true, isAnonymous: false, userId, registeredUser: { id: userId, role: 'USER' } }
      : undefined;
  });
  await app.register(meGameRoutes, { prefix: '/api/v1/me', engagement: { creditGamePoints: async () => undefined } });
  await app.ready();
  return app;
}

const get = (app: FastifyInstance, conversationId = CONV) => app.inject({ method: 'GET', url: `/api/v1${gameGroupChallengeWeekPath(conversationId)}` });
const choose = (app: FastifyInstance, templateKey: string, requestId = 'choose-0001') =>
  app.inject({ method: 'POST', url: `/api/v1${gameGroupChallengeChoosePath(CONV)}`, payload: { requestId, templateKey } });

describe('GET /me/game/group-challenges/:conversationId', () => {
  it('sert la semaine au schéma partagé : trois défis proposés, aucun choisi', async () => {
    const db = fakeGameDb();
    seedGroup(db);
    const app = await buildApp(db);

    const res = await get(app);
    expect(res.statusCode).toBe(200);
    const week = groupChallengeWeekResponseSchema.parse(res.json().data);
    expect(week.eligible).toBe(true);
    expect(week.proposals).toHaveLength(3);
    expect(week.chosen).toBeNull();
    expect(Object.keys(res.json().data).sort()).toEqual(['chosen', 'eligible', 'progress', 'proposals', 'weekKey']);
    expect(res.json().data.progress).toBeNull();
    await app.close();
  });

  it('un non-membre reçoit 409 GROUP_CHALLENGE_NOT_ALLOWED, raison `not-member` — comme pour une conversation inconnue', async () => {
    const db = fakeGameDb();
    seedGroup(db);
    seedUser(db, {}, OUTSIDER);
    const outsider = await buildApp(db, OUTSIDER);
    const member = await buildApp(db);

    for (const res of [await get(outsider), await get(member, '68b0000000000000000000ff')]) {
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ success: false, code: 'GROUP_CHALLENGE_NOT_ALLOWED', reason: 'not-member' });
    }
    await outsider.close();
    await member.close();
  });

  it('un identifiant mal formé est un 400 ; sans compte, un 401', async () => {
    const db = fakeGameDb();
    seedGroup(db);
    const app = await buildApp(db);
    expect((await get(app, 'pas-un-id')).statusCode).toBe(400);
    await app.close();

    const anonymous = await buildApp(db, null);
    expect((await get(anonymous)).statusCode).toBe(401);
    expect((await choose(anonymous, 'group-voice')).statusCode).toBe(401);
    await anonymous.close();
  });
});

describe('l’avancée du défi retenu (#21145)', () => {
  it('traverse le sérialiseur : des nombres et deux drapeaux, aucune part d’autrui', async () => {
    const db = fakeGameDb();
    seedGroup(db);
    const app = await buildApp(db);
    const [first] = groupChallengeWeekResponseSchema.parse((await get(app)).json().data).proposals;
    await choose(app, first!.key);
    const challengeId = db.gameGroupChallenge.rows[0]!.id as string;
    db.gameGroupChallengePart.rows.push(
      { id: 'part-1', challengeId, userId: USER, count: 1 },
      { id: 'part-2', challengeId, userId: OTHER, count: first!.partTarget + 7 },
    );

    const res = await get(app);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.progress).toEqual({
      total: 1 + first!.partTarget,
      mine: 1,
      commonTarget: first!.commonTarget,
      done: false,
      sign: false,
    });
    expect(res.body).not.toContain(OTHER);
    await app.close();
  });
});

describe('POST /me/game/group-challenges/:conversationId/choose', () => {
  it('choisit un défi proposé, servi ensuite à chaque membre ; un autre défi la même semaine est refusé', async () => {
    const db = fakeGameDb();
    seedGroup(db);
    const app = await buildApp(db);
    const [first, second] = groupChallengeWeekResponseSchema.parse((await get(app)).json().data).proposals;

    const chosen = await choose(app, first!.key);
    expect(chosen.statusCode).toBe(200);
    expect(groupChallengeWeekResponseSchema.parse(chosen.json().data).chosen).toEqual(first);

    const other = await buildApp(db, OTHER);
    expect(groupChallengeWeekResponseSchema.parse((await get(other)).json().data).chosen).toEqual(first);
    const refused = await choose(other, second!.key, 'choose-0002');
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: 'GROUP_CHALLENGE_NOT_ALLOWED', reason: 'already-chosen' });
    await app.close();
    await other.close();
  });

  it('un corps sans requestId est un 400 et n’écrit rien', async () => {
    const db = fakeGameDb();
    seedGroup(db);
    const app = await buildApp(db);
    const res = await app.inject({ method: 'POST', url: `/api/v1${gameGroupChallengeChoosePath(CONV)}`, payload: { templateKey: 'group-voice' } });
    expect(res.statusCode).toBe(400);
    expect(db.gameGroupChallenge.rows).toHaveLength(0);
    await app.close();
  });
});
