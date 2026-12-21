/**
 * #20694 — passer une communauté publique en privée (`PUT /communities/:id`)
 * fait entrer TOUS les occupants de ses salons qui n'en ont jamais été membres
 * (#16723), sans leur accord. Avec le rattachement à une communauté publique
 * (qui ne fait entrer personne, donc ne paie rien), c'était le contournement
 * complet du budget de #19812 : rattacher un groupe de 250 personnes, puis
 * basculer.
 *
 * Témoins : le créateur paie le nombre d'ENTRANTS ; au-delà, 429 nommé, ni
 * membre écrit, ni bascule ; un ancien membre ne revient pas et un compte non
 * ajoutable sort — ni l'un ni l'autre ne coûte. La bascule par l'équipe de la
 * plateforme (`PATCH /admin/communities/:id`) est DISPENSÉE par décision
 * écrite : rang d'administration exigé, motif et journal d'audit.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })) },
}));
jest.mock('../../../../utils/sanitize', () => ({
  SecuritySanitizer: { sanitizeText: (t: string) => t, sanitizePlainText: (t: string) => t },
}));
jest.mock('../../../../services/notifications/community-added', () => ({
  scheduleCommunityAddedAnnouncement: jest.fn(),
}));
jest.mock('../../../../services/community-member-broadcast', () => ({
  ...jest.requireActual<object>('../../../../services/community-member-broadcast'),
  communityMemberAnnouncerFrom: () => () => undefined,
}));
jest.mock('../../../../services/community-updated-broadcast', () => ({
  scheduleCommunityUpdatedBroadcastFrom: jest.fn(),
}));
jest.mock('../../../../services/conversations/communitySalonAdoption', () => ({
  ...jest.requireActual<object>('../../../../services/conversations/communitySalonAdoption'),
  closeSalonsAfterSwitch: jest.fn(async () => undefined),
}));

import { registerSettingsRoutes } from '../../../../routes/communities/settings';
import { closeSalonsAfterSwitch } from '../../../../services/conversations/communitySalonAdoption';
import { scheduleCommunityAddedAnnouncement } from '../../../../services/notifications/community-added';
import {
  COMMUNITY_ADDITION_BUDGET,
  COMMUNITY_ADDITION_BUDGET_CODE,
  COMMUNITY_ADDITION_TOO_MANY_CODE,
  spendCommunityAdditionOfTarget,
} from '../../../../utils/community-addition-budget';

const CREATEUR = '507f1f77bcf86cd7994300c0';
const COMMUNITY = '507f1f77bcf86cd799430033';
const SALON = '507f1f77bcf86cd799430055';
const ANCIEN = '507f1f77bcf86cd799430077';
const MORT = 'dead00000000000000000000';
const personne = (n: number) => `a1${n.toString(16).padStart(22, '0')}`;
const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => personne(from + i));

function prismaDouble(occupants: readonly string[]) {
  const row = {
    id: COMMUNITY,
    identifier: 'mshy_club',
    name: 'Club',
    description: null,
    avatar: null,
    banner: null,
    isPrivate: false,
    isActive: true,
    deletedAt: null,
    createdBy: CREATEUR,
    createdAt: new Date('2026-01-10T08:00:00.000Z'),
    updatedAt: new Date('2026-09-01T08:00:00.000Z'),
    creator: { id: CREATEUR, username: 'awa', displayName: 'Awa', avatar: null },
    _count: { members: 2, Conversation: 1 },
  };
  return {
    community: {
      findFirst: jest.fn<any>(async () => row),
      findUnique: jest.fn<any>(async () => row),
      update: jest.fn<any>(async () => row),
    },
    conversation: { findMany: jest.fn<any>(async () => [{ id: SALON }]) },
    participant: {
      findMany: jest.fn<any>(async () =>
        [CREATEUR, ...occupants].map((userId) => ({ userId, isActive: true, bannedAt: null })),
      ),
    },
    communityMember: {
      findMany: jest.fn<any>(async (args: any) =>
        (args.where.userId.in as string[]).includes(ANCIEN) ? [{ id: 'old', userId: ANCIEN, isActive: false }] : [],
      ),
      createMany: jest.fn<any>(async (args: any) => ({ count: args.data.length })),
      updateMany: jest.fn<any>(async () => ({ count: 0 })),
    },
    communityJoinRequest: { updateMany: jest.fn<any>(async () => ({ count: 0 })) },
    user: {
      findMany: jest.fn<any>(async (args: any) => {
        if (args.where.blockedUserIds) return [];
        return (args.where.id.in as string[]).filter((id) => id !== MORT).map((id) => ({ id }));
      }),
      findUnique: jest.fn<any>(async () => ({ blockedUserIds: [] })),
    },
  };
}

const apps: FastifyInstance[] = [];

async function build(prisma: ReturnType<typeof prismaDouble>) {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('socketIOHandler', null as never);
  app.decorate('authenticate', async (req: any) => {
    req.authContext = { isAuthenticated: true, userId: CREATEUR, registeredUser: { id: CREATEUR } };
  });
  await app.register(registerSettingsRoutes);
  await app.ready();
  apps.push(app);
  return app;
}

const goPrivate = (app: FastifyInstance) =>
  app.inject({ method: 'PUT', url: `/communities/${COMMUNITY}`, payload: { isPrivate: true } });

afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  jest.clearAllMocks();
});

/** Dix acteurs tiers ajoutent `target` ailleurs : son seau du jour est plein (#20705). */
async function saturate(app: FastifyInstance, target: string) {
  for (let i = 0; i < COMMUNITY_ADDITION_BUDGET.targetPerDay; i += 1) {
    expect((await spendCommunityAdditionOfTarget(app, target, `b2${i.toString(16).padStart(22, '0')}`)).allowed).toBe(true);
  }
  expect((await spendCommunityAdditionOfTarget(app, target, 'c3'.padEnd(24, '0'))).allowed).toBe(false);
}

describe('PUT /communities/:id — passer en privée paie le budget des ajouts (#20694)', () => {
  it('#20704 — plus d’entrants que le plafond horaire : 409 nommé avec le plafond, sans Retry-After, ni membre écrit ni bascule', async () => {
    const prisma = prismaDouble(range(0, COMMUNITY_ADDITION_BUDGET.actorPerHour + 1));
    const app = await build(prisma);

    const res = await goPrivate(app);

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      success: false,
      code: COMMUNITY_ADDITION_TOO_MANY_CODE,
      limit: COMMUNITY_ADDITION_BUDGET.actorPerHour,
    });
    expect(res.headers['retry-after']).toBeUndefined();
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
    expect(prisma.community.update).not.toHaveBeenCalled();
  });

  it('#20704 — le geste trop gros ne coûte qu’une unité : une bascule au plafond moins un passe ensuite', async () => {
    const prisma = prismaDouble(range(0, COMMUNITY_ADDITION_BUDGET.actorPerHour + 1));
    const app = await build(prisma);
    expect((await goPrivate(app)).statusCode).toBe(409);

    app.prisma.participant.findMany = prismaDouble(range(100, COMMUNITY_ADDITION_BUDGET.actorPerHour - 1))
      .participant.findMany as never;
    expect((await goPrivate(app)).statusCode).toBe(200);
  });

  it('au plafond, la bascule passe et fait entrer les occupants ; un geste de plus est refusé', async () => {
    const prisma = prismaDouble(range(0, COMMUNITY_ADDITION_BUDGET.actorPerHour));
    const app = await build(prisma);

    expect((await goPrivate(app)).statusCode).toBe(200);
    expect(prisma.communityMember.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.community.update).toHaveBeenCalledTimes(1);

    prisma.participant.findMany.mockResolvedValueOnce([{ userId: personne(999), isActive: true, bannedAt: null }]);
    const refus = await goPrivate(app);
    expect(refus.statusCode).toBe(429);
    expect(refus.json()).toMatchObject({ success: false, code: COMMUNITY_ADDITION_BUDGET_CODE });
    expect(Number(refus.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('un ancien membre (qui ne revient pas) et un compte non ajoutable (qui sort) ne coûtent rien', async () => {
    const prisma = prismaDouble([...range(0, COMMUNITY_ADDITION_BUDGET.actorPerHour), ANCIEN, MORT]);
    const app = await build(prisma);

    expect((await goPrivate(app)).statusCode).toBe(200);
    const written = (prisma.communityMember.createMany.mock.calls[0][0] as any).data.map((d: any) => d.userId);
    expect(written).toHaveLength(COMMUNITY_ADDITION_BUDGET.actorPerHour);
    expect(written).not.toContain(ANCIEN);
    expect(written).not.toContain(MORT);
  });

  it('la seconde passe reçoit le MÊME budget que la première (ses témoins : community-salon-adoption)', async () => {
    const app = await build(prismaDouble([]));
    expect((await goPrivate(app)).statusCode).toBe(200);
    expect(closeSalonsAfterSwitch).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ communityId: COMMUNITY, spend: expect.any(Function) }),
    );
  });

  it('une bascule sans occupant à faire entrer ne débite rien', async () => {
    const prisma = prismaDouble([]);
    const app = await build(prisma);
    for (let i = 0; i <= COMMUNITY_ADDITION_BUDGET.actorPerHour; i += 1) {
      expect((await goPrivate(app)).statusCode).toBe(200);
    }
  });

  describe('une cible au quota plein ne bloque plus la bascule (#20705)', () => {
    it('la bascule passe, les autres entrent, la cible saturée n\u2019entre pas et sort des salons', async () => {
      const autres = range(0, 3);
      const sature = personne(500);
      const prisma = prismaDouble([...autres, sature]);
      const app = await build(prisma);
      await saturate(app, sature);

      const res = await goPrivate(app);

      expect(res.statusCode).toBe(200);
      expect(prisma.community.update).toHaveBeenCalledTimes(1);
      const written = (prisma.communityMember.createMany.mock.calls[0][0] as any).data.map((d: any) => d.userId);
      expect(written).toEqual(autres);
      expect(closeSalonsAfterSwitch).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ outsiders: [sature] }),
      );
    });

    it('rien ne part vers la cible saturée : ni ligne, ni annonce « ajouté à une communauté »', async () => {
      const sature = personne(501);
      const prisma = prismaDouble([personne(1), sature]);
      const app = await build(prisma);
      await saturate(app, sature);

      expect((await goPrivate(app)).statusCode).toBe(200);
      const annonces = (scheduleCommunityAddedAnnouncement as jest.Mock).mock.calls.flatMap((c: any) => c[1].recipientIds);
      expect(annonces).toEqual([personne(1)]);
    });

    it('le créateur ne paie pas la cible saturée : son quota horaire reste entier pour les autres', async () => {
      const sature = personne(502);
      const app = await build(prismaDouble([sature, ...range(0, 2)]));
      await saturate(app, sature);
      expect((await goPrivate(app)).statusCode).toBe(200);

      const prisma = prismaDouble(range(10, COMMUNITY_ADDITION_BUDGET.actorPerHour - 2));
      app.prisma.participant.findMany = prisma.participant.findMany as never;
      expect((await goPrivate(app)).statusCode).toBe(200);
    });

    it('toutes les cibles saturées : la bascule passe, personne n\u2019entre', async () => {
      const sature = personne(503);
      const prisma = prismaDouble([sature]);
      const app = await build(prisma);
      await saturate(app, sature);

      expect((await goPrivate(app)).statusCode).toBe(200);
      expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
      expect(prisma.community.update).toHaveBeenCalledTimes(1);
    });

    it('toutes saturées : le créateur paie EXACTEMENT une unité, ni zéro ni moins', async () => {
      const [x, y] = [personne(504), personne(505)];
      const app = await build(prismaDouble([x, y]));
      await saturate(app, x);
      await saturate(app, y);
      expect((await goPrivate(app)).statusCode).toBe(200);

      app.prisma.participant.findMany = prismaDouble(range(20, COMMUNITY_ADDITION_BUDGET.actorPerHour - 1))
        .participant.findMany as never;
      expect((await goPrivate(app)).statusCode).toBe(200);
      app.prisma.participant.findMany = prismaDouble([personne(900)]).participant.findMany as never;
      expect((await goPrivate(app)).statusCode).toBe(429);
    });

    it('une écriture qui lève REND le débit : trois 500 rejoués ne font pas sortir ceux qui devaient entrer', async () => {
      const occupants = [personne(600), personne(601)];
      const prisma = prismaDouble(occupants);
      prisma.communityMember.createMany
        .mockRejectedValueOnce(new Error('panne'))
        .mockRejectedValueOnce(new Error('panne'))
        .mockRejectedValueOnce(new Error('panne'));
      const app = await build(prisma);

      for (let i = 0; i < COMMUNITY_ADDITION_BUDGET.pairPerDay; i += 1) {
        expect((await goPrivate(app)).statusCode).toBe(500);
      }
      expect((await goPrivate(app)).statusCode).toBe(200);

      const written = (prisma.communityMember.createMany.mock.calls.at(-1)![0] as any).data.map((d: any) => d.userId);
      expect(written).toEqual(occupants);
      expect(closeSalonsAfterSwitch).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ outsiders: [] }));
    });
  });
});

