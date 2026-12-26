/**
 * #20694 — rattacher une conversation existante à une communauté PRIVÉE
 * (`POST /communities/:id/conversations/:conversationId`) fait de ses
 * participants des membres, sans leur accord (#16703). C'est la loi de
 * `POST …/invite`, donc son BUDGET (#19812, #20464). Jusqu'ici le
 * rattachement ne débitait rien : un groupe de 250 personnes, créé hors de
 * toute communauté, entrait d'un geste dans une communauté privée.
 *
 * Témoins : l'acteur paie le nombre d'ENTRANTS (un membre déjà actif ne coûte
 * rien) ; au-delà, 429 nommé sans ligne de membre ni rattachement ; une
 * tentative vers un compte non ajoutable se paie ; une communauté PUBLIQUE ne
 * fait entrer personne, donc ne débite rien.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

jest.mock('../../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

jest.mock('../../../../routes/communities/member-presence', () => ({
  gateConversationParticipantsPresence: jest.fn(async (_p: unknown, _v: unknown, rows: unknown[]) => rows),
}));

jest.mock('../../../../routes/users/presence-gate', () => ({
  viewerFromRequest: () => null,
}));

jest.mock('../../../../services/community-member-broadcast', () => {
  const announced: unknown[] = [];
  const announcer = jest.fn((changes: readonly unknown[]) => {
    announced.push(...changes);
  });
  return {
    ...jest.requireActual<object>('../../../../services/community-member-broadcast'),
    communityMemberAnnouncerFrom: () => announcer,
    __announced: announced,
    __announcer: announcer,
  };
});

import { registerCoreRoutes } from '../../../../routes/communities/core';
import * as memberBroadcast from '../../../../services/community-member-broadcast';
import {
  COMMUNITY_ADDITION_BUDGET,
  COMMUNITY_ADDITION_BUDGET_CODE,
  COMMUNITY_ADDITION_TOO_MANY_CODE,
  spendCommunityAdditionOfTarget,
} from '../../../../utils/community-addition-budget';

const announced = (memberBroadcast as unknown as { __announced: unknown[] }).__announced;
const announcedUserIds = () => announced.map((change) => (change as { userId: string }).userId);

const CREATEUR = '507f1f77bcf86cd799439011';
const COMMUNAUTE = '507f1f77bcf86cd7994390aa';
const CONVERSATION = '507f1f77bcf86cd7994390bb';
const personne = (n: number) => `a1${n.toString(16).padStart(22, '0')}`;
const MORT = 'dead00000000000000000000';

type Monde = {
  readonly isPrivate: boolean;
  readonly participants: readonly string[];
  readonly membresActifs?: readonly string[];
  readonly membresInactifs?: readonly string[];
};

function prismaDouble(monde: Monde) {
  const membres = monde.membresActifs ?? [];
  return {
    community: {
      findFirst: jest.fn<any>(async () => ({ id: COMMUNAUTE, createdBy: CREATEUR, isPrivate: monde.isPrivate, members: [] })),
    },
    conversation: {
      findFirst: jest.fn<any>(async () => ({
        id: CONVERSATION,
        type: 'group',
        encryptionMode: null,
        communityId: null,
        participants: [
          { userId: CREATEUR, role: 'admin', isActive: true, bannedAt: null },
          ...monde.participants.map((userId) => ({ userId, role: 'member', isActive: true, bannedAt: null })),
        ],
      })),
      update: jest.fn<any>(async () => ({
        id: CONVERSATION,
        communityId: COMMUNAUTE,
        participants: [],
        _count: { messages: 0, participants: monde.participants.length + 1 },
      })),
    },
    communityMember: {
      findMany: jest.fn<any>(async () => [
        ...membres.map((userId, i) => ({ id: `row${i}`, userId, isActive: true })),
        ...(monde.membresInactifs ?? []).map((userId, i) => ({ id: `old${i}`, userId, isActive: false })),
      ]),
      createMany: jest.fn<any>(async (args: any) => ({ count: args.data.length })),
      updateMany: jest.fn<any>(async (args: any) => ({ count: (args.where.id.in as string[]).length })),
    },
    communityJoinRequest: { updateMany: jest.fn<any>(async () => ({ count: 0 })) },
    user: {
      findMany: jest.fn<any>(async (args: any) =>
        (args.where.id.in as string[]).filter((id) => id !== MORT).map((id) => ({ id })),
      ),
      findFirst: jest.fn<any>(async () => null),
    },
  };
}

const apps: FastifyInstance[] = [];

async function build(prisma: ReturnType<typeof prismaDouble>) {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (req: unknown) => {
    (req as { authContext: unknown }).authContext = {
      isAuthenticated: true,
      userId: CREATEUR,
      registeredUser: { id: CREATEUR, role: 'USER' },
    };
  });
  app.decorate('prisma', prisma as never);
  await app.register(registerCoreRoutes);
  await app.ready();
  apps.push(app);
  return app;
}

const attach = (app: FastifyInstance) =>
  app.inject({ method: 'POST', url: `/communities/${COMMUNAUTE}/conversations/${CONVERSATION}` });

const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => personne(from + i));

const conversationWith = (participants: readonly string[]) => ({
  id: CONVERSATION,
  type: 'group',
  encryptionMode: null,
  communityId: null,
  participants: [
    { userId: CREATEUR, role: 'admin', isActive: true, bannedAt: null },
    ...participants.map((userId) => ({ userId, role: 'member', isActive: true, bannedAt: null })),
  ],
});

/** Dix acteurs tiers ajoutent `target` ailleurs : son seau du jour est plein (#20705). */
async function saturate(app: FastifyInstance, target: string) {
  for (let i = 0; i < COMMUNITY_ADDITION_BUDGET.targetPerDay; i += 1) {
    expect((await spendCommunityAdditionOfTarget(app, target, `b2${i.toString(16).padStart(22, '0')}`)).allowed).toBe(true);
  }
  expect((await spendCommunityAdditionOfTarget(app, target, 'c3'.padEnd(24, '0'))).allowed).toBe(false);
}

afterEach(async () => {
  announced.length = 0;
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

describe('POST /communities/:id/conversations/:conversationId — le rattachement paie le budget des ajouts (#20694)', () => {
  it('#20704 — plus d’entrants que le plafond horaire : 409 nommé avec le plafond, sans Retry-After, ni membre écrit ni salon rattaché', async () => {
    const prisma = prismaDouble({ isPrivate: true, participants: range(0, COMMUNITY_ADDITION_BUDGET.actorPerHour + 1) });
    const app = await build(prisma);

    const res = await attach(app);

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      success: false,
      code: COMMUNITY_ADDITION_TOO_MANY_CODE,
      limit: COMMUNITY_ADDITION_BUDGET.actorPerHour,
    });
    expect(res.headers['retry-after']).toBeUndefined();
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
    expect(prisma.conversation.update).not.toHaveBeenCalled();
  });

  it('au plafond, le rattachement passe ; le geste suivant, même d’une personne, est refusé', async () => {
    const prisma = prismaDouble({ isPrivate: true, participants: range(0, COMMUNITY_ADDITION_BUDGET.actorPerHour) });
    const app = await build(prisma);

    expect((await attach(app)).statusCode).toBe(200);
    expect(prisma.communityMember.createMany).toHaveBeenCalledTimes(1);

    prisma.conversation.findFirst.mockResolvedValueOnce({
      id: CONVERSATION,
      type: 'group',
      encryptionMode: null,
      communityId: null,
      participants: [
        { userId: CREATEUR, role: 'admin', isActive: true, bannedAt: null },
        { userId: personne(500), role: 'member', isActive: true, bannedAt: null },
      ],
    });
    const refus = await attach(app);
    expect(refus.statusCode).toBe(429);
    expect(refus.json()).toMatchObject({ success: false, code: COMMUNITY_ADDITION_BUDGET_CODE });
    expect(Number(refus.headers['retry-after'])).toBeGreaterThan(0);
    expect(prisma.communityMember.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.conversation.update).toHaveBeenCalledTimes(1);
  });

  it('un participant déjà membre actif ne coûte rien', async () => {
    const deja = range(0, COMMUNITY_ADDITION_BUDGET.actorPerHour);
    const prisma = prismaDouble({ isPrivate: true, participants: [...deja, personne(900)], membresActifs: deja });
    const app = await build(prisma);

    expect((await attach(app)).statusCode).toBe(200);
    expect(prisma.communityMember.createMany).toHaveBeenCalledWith({
      data: [{ communityId: COMMUNAUTE, userId: personne(900), role: 'member' }],
    });
  });

  it('une tentative vers un compte non ajoutable se paie : la porte n’est pas un sondage gratuit', async () => {
    const prisma = prismaDouble({ isPrivate: true, participants: [...range(0, COMMUNITY_ADDITION_BUDGET.actorPerHour - 1), MORT] });
    const app = await build(prisma);

    const refused = await attach(app);
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ code: 'COMMUNITY_PARTICIPANT_NOT_ADDABLE' });
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
    expect(prisma.conversation.update).not.toHaveBeenCalled();

    prisma.conversation.findFirst.mockResolvedValueOnce({
      id: CONVERSATION,
      type: 'group',
      encryptionMode: null,
      communityId: null,
      participants: [
        { userId: CREATEUR, role: 'admin', isActive: true, bannedAt: null },
        ...range(100, COMMUNITY_ADDITION_BUDGET.actorPerHour).map((userId) => ({ userId, role: 'member', isActive: true, bannedAt: null })),
      ],
    });
    expect((await attach(app)).statusCode).toBe(429);
  });

  it('une communauté PUBLIQUE ne fait entrer personne : rien n’est débité', async () => {
    const prisma = prismaDouble({ isPrivate: false, participants: range(0, COMMUNITY_ADDITION_BUDGET.actorPerDay + 50) });
    const app = await build(prisma);

    expect((await attach(app)).statusCode).toBe(200);
    expect((await attach(app)).statusCode).toBe(200);
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
  });

  describe('une cible au quota plein ne bloque plus le rattachement (#20705)', () => {
    it('une saturée parmi trois : 200, les autres entrent, elle n’y entre pas et le salon se rattache', async () => {
      const autres = range(0, 2);
      const sature = personne(500);
      const prisma = prismaDouble({ isPrivate: true, participants: [autres[0], sature, autres[1]] });
      const app = await build(prisma);
      await saturate(app, sature);

      const res = await attach(app);

      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain(sature);
      expect(prisma.conversation.update).toHaveBeenCalledTimes(1);
      expect(prisma.communityMember.createMany).toHaveBeenCalledTimes(1);
      expect(prisma.communityMember.createMany).toHaveBeenCalledWith({
        data: autres.map((userId) => ({ communityId: COMMUNAUTE, userId, role: 'member' })),
      });
      expect(announcedUserIds()).toEqual(autres);
    });

    it('toutes saturées : 200, salon rattaché, aucune ligne, et l’acteur paie exactement une unité', async () => {
      const [x, y] = [personne(503), personne(504)];
      const prisma = prismaDouble({ isPrivate: true, participants: [x, y] });
      const app = await build(prisma);
      await saturate(app, x);
      await saturate(app, y);

      expect((await attach(app)).statusCode).toBe(200);
      expect(prisma.conversation.update).toHaveBeenCalledTimes(1);
      expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
      expect(prisma.communityMember.updateMany).not.toHaveBeenCalled();
      expect(announcedUserIds()).toEqual([]);

      prisma.conversation.findFirst.mockResolvedValueOnce(
        conversationWith(range(20, COMMUNITY_ADDITION_BUDGET.actorPerHour - 1)),
      );
      expect((await attach(app)).statusCode).toBe(200);
      prisma.conversation.findFirst.mockResolvedValueOnce(conversationWith([personne(900)]));
      const refus = await attach(app);
      expect(refus.statusCode).toBe(429);
      expect(refus.json()).toMatchObject({ success: false, code: COMMUNITY_ADDITION_BUDGET_CODE });
    });

    it('une saturée et deux admis : l’acteur ne paie que les deux admis', async () => {
      const sature = personne(502);
      const prisma = prismaDouble({ isPrivate: true, participants: [sature, ...range(0, 2)] });
      const app = await build(prisma);
      await saturate(app, sature);

      expect((await attach(app)).statusCode).toBe(200);
      expect(prisma.communityMember.createMany).toHaveBeenCalledWith({
        data: range(0, 2).map((userId) => ({ communityId: COMMUNAUTE, userId, role: 'member' })),
      });

      prisma.conversation.findFirst.mockResolvedValueOnce(
        conversationWith(range(10, COMMUNITY_ADDITION_BUDGET.actorPerHour - 2)),
      );
      expect((await attach(app)).statusCode).toBe(200);
      prisma.conversation.findFirst.mockResolvedValueOnce(conversationWith([personne(900)]));
      expect((await attach(app)).statusCode).toBe(429);
    });

    it('une saturée en réactivation : ni réactivation ni annonce pour elle', async () => {
      const admis = personne(600);
      const sature = personne(601);
      const prisma = prismaDouble({
        isPrivate: true,
        participants: [admis, sature],
        membresInactifs: [admis, sature],
      });
      const app = await build(prisma);
      await saturate(app, sature);

      expect((await attach(app)).statusCode).toBe(200);
      expect(prisma.conversation.update).toHaveBeenCalledTimes(1);
      expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
      expect(prisma.communityMember.updateMany).toHaveBeenCalledTimes(1);
      expect((prisma.communityMember.updateMany.mock.calls[0][0] as any).where).toEqual({
        id: { in: ['old0'] },
        isActive: false,
      });
      expect(announcedUserIds()).toEqual([admis]);
    });

    it('createMany lève : 500, puis le débit se rend — rejouer pairPerDay fois ne fait pas sortir les entrants', async () => {
      const entrants = [personne(600), personne(601)];
      const prisma = prismaDouble({ isPrivate: true, participants: entrants });
      prisma.communityMember.createMany
        .mockRejectedValueOnce(new Error('panne'))
        .mockRejectedValueOnce(new Error('panne'))
        .mockRejectedValueOnce(new Error('panne'));
      const app = await build(prisma);

      for (let i = 0; i < COMMUNITY_ADDITION_BUDGET.pairPerDay; i += 1) {
        expect((await attach(app)).statusCode).toBe(500);
      }
      expect((await attach(app)).statusCode).toBe(200);

      const written = (prisma.communityMember.createMany.mock.calls.at(-1)![0] as any).data.map(
        (d: any) => d.userId,
      );
      expect(written).toEqual(entrants);
      expect(prisma.conversation.update).toHaveBeenCalledTimes(1);
    });

    it('conversation.update lève : 500, puis le débit se rend — rejouer pairPerDay fois réécrit les entrants', async () => {
      const entrants = [personne(600), personne(601)];
      const prisma = prismaDouble({ isPrivate: true, participants: entrants });
      prisma.conversation.update
        .mockRejectedValueOnce(new Error('panne'))
        .mockRejectedValueOnce(new Error('panne'))
        .mockRejectedValueOnce(new Error('panne'));
      const app = await build(prisma);

      for (let i = 0; i < COMMUNITY_ADDITION_BUDGET.pairPerDay; i += 1) {
        expect((await attach(app)).statusCode).toBe(500);
      }
      expect((await attach(app)).statusCode).toBe(200);

      expect(prisma.communityMember.createMany).toHaveBeenCalledTimes(COMMUNITY_ADDITION_BUDGET.pairPerDay + 1);
      const written = (prisma.communityMember.createMany.mock.calls.at(-1)![0] as any).data.map(
        (d: any) => d.userId,
      );
      expect(written).toEqual(entrants);
    });
  });
});
