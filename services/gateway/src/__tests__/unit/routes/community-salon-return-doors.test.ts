/**
 * #16703 — les trois chemins qui REMETTENT quelqu'un dans un salon d'une
 * communauté privée consultent la loi de la communauté (`planSalonEntry` /
 * `planCommunityAdmission`), comme les portes d'entrée de #16695 :
 *
 *  1. débannir (`leverBannissementDeParticipant`, cœur de `…/unban`) ;
 *  2. rattacher une conversation à une communauté privée
 *     (`POST /communities/:id/conversations/:conversationId`) ;
 *  3. restaurer un « supprimé pour moi »
 *     (`POST /api/conversations/:id/restore-for-me`).
 *
 * Les témoins observent les ÉCRITURES (participant, ligne de communauté,
 * conversation), jamais le seul statut : un double Prisma répond ce qu'on lui
 * dit, seul ce qui s'écrit distingue la loi appliquée de la loi ignorée.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';

const mockResolveConversationId = jest.fn<any>();

jest.mock('../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: any[]) => mockResolveConversationId(...args),
}));
jest.mock('../../../utils/participant-lookup-cache', () => ({ invalidateParticipantLookup: jest.fn<any>() }));
jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn<any>().mockReturnValue({ error: jest.fn<any>(), info: jest.fn<any>(), warn: jest.fn<any>(), debug: jest.fn<any>() }) },
}));
jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: { child: jest.fn<any>().mockReturnValue({ error: jest.fn<any>(), info: jest.fn<any>(), warn: jest.fn<any>(), debug: jest.fn<any>() }) },
}));
jest.mock('../../../services/message-translation/conversationLanguageChanges', () => ({
  announceConversationLanguageChange: jest.fn<any>(),
}));
const mockEmitMemberCount = jest.fn<any>();
jest.mock('../../../socketio/emitConversationMemberCount', () => ({
  emitConversationMemberCountEvent: (...args: any[]) => mockEmitMemberCount(...args),
}));
jest.mock('../../../routes/communities/member-presence', () => ({
  gateConversationParticipantsPresence: jest.fn<any>(async (_p: unknown, _v: unknown, rows: unknown[]) => rows),
}));
jest.mock('../../../routes/users/presence-gate', () => ({
  viewerFromRequest: () => null,
}));
jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: jest.fn(() => async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    (request as unknown as Record<string, unknown>).authContext = { type: 'registered', userId: ACTEUR, hasFullAccess: true };
  }),
  UnifiedAuthRequest: {},
}));

import { activeMembersAsked } from '../../helpers/community-activity-asked';
import { departedMembers } from '../../../services/community-activity-reads';
import { leverBannissementDeParticipant } from '../../../routes/conversations/participant-ban-core';
import { announceConversationLanguageChange } from '../../../services/message-translation/conversationLanguageChanges';
import { registerCoreRoutes } from '../../../routes/communities/core';
import userDeletionsRoutes from '../../../routes/user-deletions';

const CONV_ID = '507f1f77bcf86cd799439011';
const ACTEUR = '507f1f77bcf86cd799439022';
const CIBLE = '507f1f77bcf86cd799439033';
const COMMUNAUTE = '507f1f77bcf86cd799439044';
const CREATEUR = '507f1f77bcf86cd7994390c0';

type Ligne = { readonly userId: string; readonly role: string; readonly leftAt: Date | null };
type Monde = {
  readonly isPrivate?: boolean;
  readonly desactivee?: boolean;
  readonly lignes: readonly Ligne[];
  readonly vivants?: readonly string[];
  /** Retirés de la communauté APRÈS le verdict : la relecture d'après écriture ne les trouve plus (#20890). */
  readonly retiresApresVerdict?: readonly string[];
  /** La relecture d'après écriture lève (#20890). */
  readonly relecturePanne?: boolean;
  /** L'écriture de l'adhésion à la communauté lève après celle de la ligne `Participant` (#20900). */
  readonly admissionPanne?: boolean;
  readonly createur?: string;
  /** #23654 — la conversation se clôt APRÈS le verdict : la relecture d'après écriture la voit close. */
  readonly closeApresVerdict?: boolean;
  /** #23654 — la relecture de la conversation d'après écriture lève. */
  readonly conversationIllisible?: boolean;
  /** #23654 — la conversation n'existe plus à la relecture. */
  readonly conversationAbsente?: boolean;
};

const membre = (userId: string, role = 'member'): Ligne => ({ userId, role, leftAt: null });
const ancien = (userId: string): Ligne => ({ userId, role: 'member', leftAt: new Date('2026-11-01T00:00:00Z') });

/** La communauté, ses lignes, et la vérification « compte vivant sans blocage ». */
function communauteDouble(monde: Monde) {
  return {
    community: {
      findFirst: jest.fn<any>(async (args: any) => {
        if (args.where.id !== COMMUNAUTE) return null;
        const where = args.select.members.where;
        return {
          id: COMMUNAUTE,
          createdBy: monde.createur ?? CREATEUR,
          isPrivate: monde.isPrivate ?? true,
          deletedAt: monde.desactivee === true ? new Date('2026-11-01T00:00:00Z') : null,
          members: monde.lignes.filter((l) => l.userId === where.userId && (l.leftAt === null) === (activeMembersAsked(where) ?? true)),
        };
      }),
    },
    communityMember: {
      findMany: jest.fn<any>(async (args: any) => monde.lignes
        .filter((l) => args.where.communityId === COMMUNAUTE && args.where.userId.in.includes(l.userId))
        .map((l) => ({ id: `cm-${l.userId}`, ...l }))),
      findFirst: jest.fn<any>(async (args: any) => {
        if (monde.relecturePanne) throw new Error('mongo indisponible');
        if (args.where.communityId !== COMMUNAUTE) return null;
        if ((monde.retiresApresVerdict ?? []).includes(args.where.userId)) return null;
        const ligne = monde.lignes.find((l) => l.userId === args.where.userId && l.leftAt === null);
        return ligne ? { id: `cm-${ligne.userId}` } : null;
      }),
      updateMany: jest.fn<any>(async () => {
        if (monde.admissionPanne) throw new Error('communityMember.updateMany indisponible');
        return { count: 1 };
      }),
      createMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
    },
    user: {
      findMany: jest.fn<any>(async (a: any) => (a?.where?.id?.in ?? [])
        .filter((id: string) => monde.vivants === undefined || monde.vivants.includes(id))
        .map((id: string) => ({ id }))),
      findFirst: jest.fn<any>(async () => null),
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockResolveConversationId.mockResolvedValue(CONV_ID);
});

// ─── 1. Débannir ─────────────────────────────────────────────────────────────

const CIBLE_BANNIE = {
  id: 'p-cible',
  userId: CIBLE as string | null,
  role: 'member',
  isActive: false,
  leftAt: new Date('2026-11-01T10:00:00Z'),
  bannedAt: new Date('2026-11-01T10:00:00Z'),
  language: 'fr',
  displayName: 'Bob',
  shareLinkId: null,
};

async function debannir(monde: Monde & { readonly communityId?: string | null; readonly cible?: typeof CIBLE_BANNIE; readonly communityBudget?: any; readonly socketIO?: any }) {
  const prisma: any = {
    ...communauteDouble(monde),
    participant: {
      findFirst: jest.fn<any>()
        .mockResolvedValueOnce({ id: 'p-acteur', role: 'moderator', conversation: { isActive: true, communityId: monde.communityId === undefined ? COMMUNAUTE : monde.communityId } })
        .mockResolvedValueOnce(monde.cible ?? CIBLE_BANNIE),
      update: jest.fn<any>().mockResolvedValue({}),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    conversation: {
      findUnique: jest.fn<any>(async () => {
        if (monde.conversationIllisible) throw new Error('mongo indisponible');
        if (monde.conversationAbsente) return null;
        return { isActive: monde.closeApresVerdict !== true, deletedAt: null };
      }),
    },
  };
  const verdict = await leverBannissementDeParticipant({
    prisma,
    conversationIdentifier: CONV_ID,
    targetKey: CIBLE,
    currentUserId: ACTEUR,
    platformRole: 'USER',
    socketIO: monde.socketIO ?? null,
    ...(monde.communityBudget !== undefined ? { communityBudget: monde.communityBudget } : {}),
  });
  return { verdict, prisma };
}

describe('#16703 — débannir dans un salon d’une communauté privée', () => {
  it('lève le bannissement SANS rendre le salon à un non-membre quand le modérateur n’est que membre de la communauté', async () => {
    const { verdict, prisma } = await debannir({ lignes: [membre(ACTEUR), ancien(CIBLE)] });

    expect(verdict.genre).toBe('ok');
    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'p-cible' }, data: { bannedAt: null } });
    expect(prisma.communityMember.updateMany).not.toHaveBeenCalled();
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
  });

  it('rend le salon et fait entrer dans la communauté quand le modérateur y est administrateur ou modérateur', async () => {
    const { prisma } = await debannir({ lignes: [membre(ACTEUR, 'moderator'), ancien(CIBLE)] });

    expect(prisma.participant.update).toHaveBeenCalledWith({
      where: { id: 'p-cible' },
      data: { bannedAt: null, isActive: true, leftAt: null },
    });
    expect(prisma.communityMember.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [`cm-${CIBLE}`] }, ...departedMembers },
      data: { isActive: true, leftAt: null, role: 'member' },
    });
  });

  it('rend le salon sans rien écrire à la communauté quand la cible en est restée membre', async () => {
    const { prisma } = await debannir({ lignes: [membre(ACTEUR), membre(CIBLE)] });

    expect(prisma.participant.update).toHaveBeenCalledWith({
      where: { id: 'p-cible' },
      data: { bannedAt: null, isActive: true, leftAt: null },
    });
    expect(prisma.communityMember.updateMany).not.toHaveBeenCalled();
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
  });

  it('ne rend pas le salon à un compte qui ne peut plus entrer (compte supprimé), même par un administrateur', async () => {
    const { prisma } = await debannir({ lignes: [membre(ACTEUR, 'admin'), ancien(CIBLE)], vivants: [] });

    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'p-cible' }, data: { bannedAt: null } });
    expect(prisma.communityMember.updateMany).not.toHaveBeenCalled();
  });

  it('ne rend pas le salon à un invité sans compte quand le modérateur n’est que membre de la communauté', async () => {
    const { prisma } = await debannir({ lignes: [membre(ACTEUR)], cible: { ...CIBLE_BANNIE, userId: null } });

    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'p-cible' }, data: { bannedAt: null } });
  });

  it('ne change rien dans une communauté publique', async () => {
    const { prisma } = await debannir({ isPrivate: false, lignes: [membre(ACTEUR), ancien(CIBLE)] });

    expect(prisma.participant.update).toHaveBeenCalledWith({
      where: { id: 'p-cible' },
      data: { bannedAt: null, isActive: true, leftAt: null },
    });
    expect(prisma.communityMember.findMany).not.toHaveBeenCalled();
  });

  it('garde comme une privée une communauté publique DÉSACTIVÉE', async () => {
    const { prisma } = await debannir({ isPrivate: false, desactivee: true, lignes: [membre(ACTEUR), ancien(CIBLE)] });

    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'p-cible' }, data: { bannedAt: null } });
  });

  it('ne change rien hors communauté', async () => {
    const { prisma } = await debannir({ communityId: null, lignes: [] });

    expect(prisma.community.findFirst).not.toHaveBeenCalled();
    expect(prisma.participant.update).toHaveBeenCalledWith({
      where: { id: 'p-cible' },
      data: { bannedAt: null, isActive: true, leftAt: null },
    });
  });
});

// ─── 2. Rattacher une conversation ───────────────────────────────────────────

async function rattacher(monde: Monde & { readonly participants: ReadonlyArray<{ userId: string | null; role: string; isActive?: boolean }> }) {
  const prisma: any = {
    ...communauteDouble(monde),
    community: {
      findFirst: jest.fn<any>(async () => ({
        id: COMMUNAUTE,
        createdBy: CREATEUR,
        isPrivate: monde.isPrivate ?? true,
        members: [{ role: 'admin' }],
      })),
    },
    conversation: {
      findFirst: jest.fn<any>().mockResolvedValue({
        id: CONV_ID,
        communityId: null,
        participants: monde.participants.map((p) => ({ isActive: true, ...p })),
      }),
      update: jest.fn<any>().mockResolvedValue({ id: CONV_ID, communityId: COMMUNAUTE, participants: [], _count: { messages: 0, participants: 0 } }),
    },
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (req: any) => {
    req.authContext = { isAuthenticated: true, userId: ACTEUR, registeredUser: { id: ACTEUR, role: 'USER' } };
  });
  app.decorate('prisma', prisma);
  await app.register(registerCoreRoutes);
  await app.ready();
  try {
    const res = await app.inject({ method: 'POST', url: `/communities/${COMMUNAUTE}/conversations/${CONV_ID}` });
    return { res, prisma };
  } finally {
    await app.close();
  }
}

describe('#16703 — rattacher une conversation à une communauté privée', () => {
  const ADMIN_CONV = { userId: ACTEUR, role: 'admin' };

  it('fait entrer dans la communauté les participants qui n’en sont pas membres', async () => {
    const { res, prisma } = await rattacher({
      lignes: [membre(ACTEUR, 'admin')],
      participants: [ADMIN_CONV, { userId: CIBLE, role: 'member' }, { userId: null, role: 'member' }],
    });

    expect(res.statusCode).toBe(200);
    expect(prisma.conversation.update).toHaveBeenCalled();
    expect(prisma.communityMember.createMany).toHaveBeenCalledWith({
      data: [{ id: expect.any(String), communityId: COMMUNAUTE, userId: CIBLE, role: 'member' }],
    });    expect(prisma.communityMember.createMany.mock.invocationCallOrder[0])
      .toBeLessThan(prisma.conversation.update.mock.invocationCallOrder[0]);
  });

  it('refuse sans rien écrire quand un participant ne peut pas entrer dans la communauté', async () => {
    const { res, prisma } = await rattacher({
      lignes: [membre(ACTEUR, 'admin')],
      vivants: [],
      participants: [ADMIN_CONV, { userId: CIBLE, role: 'member' }],
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('COMMUNITY_PARTICIPANT_NOT_ADDABLE');
    expect(prisma.conversation.update).not.toHaveBeenCalled();
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
  });

  it('ne compte pas un participant parti du salon', async () => {
    const { res, prisma } = await rattacher({
      lignes: [membre(ACTEUR, 'admin')],
      vivants: [],
      participants: [ADMIN_CONV, { userId: CIBLE, role: 'member', isActive: false }],
    });

    expect(res.statusCode).toBe(200);
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
  });

  it('ne fait entrer personne dans une communauté publique', async () => {
    const { res, prisma } = await rattacher({
      isPrivate: false,
      lignes: [membre(ACTEUR, 'admin')],
      participants: [ADMIN_CONV, { userId: CIBLE, role: 'member' }],
    });

    expect(res.statusCode).toBe(200);
    expect(prisma.communityMember.findMany).not.toHaveBeenCalled();
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
  });
});

// ─── 3. Restaurer un « supprimé pour moi » ───────────────────────────────────

async function restaurer(monde: Monde & { readonly communityId?: string | null }) {
  const prisma: any = {
    ...communauteDouble(monde),
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({
        id: 'p-acteur',
        deletedForMe: new Date('2026-11-01'),
        bannedAt: null,
        language: 'fr',
        conversation: { isActive: true, communityId: monde.communityId === undefined ? COMMUNAUTE : monde.communityId },
      }),
      update: jest.fn<any>().mockResolvedValue({}),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
    },
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma);
  await app.register(userDeletionsRoutes);
  await app.ready();
  try {
    const res = await app.inject({ method: 'POST', url: `/api/v1/conversations/${CONV_ID}/restore-for-me` });
    return { res, prisma };
  } finally {
    await app.close();
  }
}

describe('#16703 — restaurer un « supprimé pour moi » dans un salon d’une communauté privée', () => {
  it('refuse à qui n’est plus membre de la communauté, sans rallumer sa ligne', async () => {
    const { res, prisma } = await restaurer({ lignes: [ancien(ACTEUR)] });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('COMMUNITY_MEMBERS_ONLY');
    expect(prisma.participant.update).not.toHaveBeenCalled();
  });

  it('restaure un membre actif de la communauté', async () => {
    const { res, prisma } = await restaurer({ lignes: [membre(ACTEUR)] });

    expect(res.statusCode).toBe(200);
    expect(prisma.participant.update).toHaveBeenCalled();
  });

  it('restaure hors communauté et dans une communauté publique', async () => {
    const horsCommunaute = await restaurer({ communityId: null, lignes: [] });
    const publique = await restaurer({ isPrivate: false, lignes: [] });

    expect(horsCommunaute.res.statusCode).toBe(200);
    expect(publique.res.statusCode).toBe(200);
  });
});

/**
 * #20740 — débannir quelqu'un qui a QUITTÉ la communauté (ou qui n'en était
 * plus) l'y fait rentrer sans son accord : c'est un ajout, il paie le budget.
 * Refusé, le bannissement est levé sans rendre l'appartenance — l'issue d'un
 * refus de la communauté. Une cible restée membre n'entre pas : rien ne coûte.
 */
describe('#20740 — débannir paie le budget des ajouts quand il fait rentrer dans la communauté', () => {
  const budget = (allowed: boolean) => {
    const rendre = jest.fn(async () => undefined);
    const spend = jest.fn(async (_actorId: string, _admission: unknown) => ({ verdict: { allowed, retryAfter: allowed ? 0 : 60 }, rendre }));
    return { spend, rendre };
  };

  it('refusé par le budget : lève le bannissement SANS rendre le salon ni la communauté', async () => {
    const b = budget(false);
    const { verdict, prisma } = await debannir({ lignes: [membre(ACTEUR, 'moderator'), ancien(CIBLE)], communityBudget: b.spend });

    expect(verdict.genre).toBe('ok');
    expect(b.spend).toHaveBeenCalledWith(ACTEUR, expect.objectContaining({ kind: 'admitted' }));
    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'p-cible' }, data: { bannedAt: null } });
    expect(prisma.communityMember.updateMany).not.toHaveBeenCalled();
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
  });

  it('accepté : rend le salon et la communauté, sans rendre le débit', async () => {
    const b = budget(true);
    const { prisma } = await debannir({ lignes: [membre(ACTEUR, 'moderator'), ancien(CIBLE)], communityBudget: b.spend });

    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'p-cible' }, data: { bannedAt: null, isActive: true, leftAt: null } });
    expect(prisma.communityMember.updateMany).toHaveBeenCalled();
    expect(b.rendre).not.toHaveBeenCalled();
  });

  it('une écriture qui lève rend le débit', async () => {
    const echec = budget(true);
    const prisma: any = {
      ...communauteDouble({ lignes: [membre(ACTEUR, 'moderator'), ancien(CIBLE)] }),
      participant: {
        findFirst: jest.fn<any>()
          .mockResolvedValueOnce({ id: 'p-acteur', role: 'moderator', conversation: { isActive: true, communityId: COMMUNAUTE } })
          .mockResolvedValueOnce(CIBLE_BANNIE),
        update: jest.fn<any>().mockRejectedValue(new Error('base indisponible')),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
    };
    await expect(leverBannissementDeParticipant({
      prisma, conversationIdentifier: CONV_ID, targetKey: CIBLE, currentUserId: ACTEUR, platformRole: 'USER', socketIO: null, communityBudget: echec.spend as never,
    })).rejects.toThrow('base indisponible');
    expect(echec.rendre).toHaveBeenCalledTimes(1);
  });

  it('#20900 — une adhésion qui lève après le débannissement rend le débit, et le geste se rend comme un refus de la communauté', async () => {
    const b = budget(true);
    const { verdict } = await debannir({ lignes: [membre(ACTEUR, 'moderator'), ancien(CIBLE)], communityBudget: b.spend, admissionPanne: true });
    expect(verdict.genre).toBe('ok');
    expect(b.rendre).toHaveBeenCalledTimes(1);
  });

  it('#20900 — la ligne rendue se referme à son état d’avant quand l’adhésion lève : ni retour annoncé, ni rejointe, mais le débannissement se diffuse', async () => {
    const joinUserToConversationRoom = jest.fn<any>().mockResolvedValue(undefined);
    const io = { to: jest.fn<any>(() => ({ emit: jest.fn<any>() })) };
    const socketIO = { getManager: () => ({ getIO: () => io, joinUserToConversationRoom }) };
    const { verdict, prisma } = await debannir({ lignes: [membre(ACTEUR, 'moderator'), ancien(CIBLE)], admissionPanne: true, socketIO });

    expect(verdict.genre).toBe('ok');
    expect(prisma.participant.updateMany).toHaveBeenCalledWith({
      where: { id: 'p-cible', isActive: true },
      data: { isActive: false, leftAt: CIBLE_BANNIE.leftAt },
    });
    expect(announceConversationLanguageChange).not.toHaveBeenCalled();
    expect(joinUserToConversationRoom).not.toHaveBeenCalled();
    expect(mockEmitMemberCount).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ membershipRestored: false }) }));
  });

  it('une cible restée membre n’entre pas dans la communauté : le geste ne coûte rien', async () => {
    const b = budget(false);
    const { prisma } = await debannir({ lignes: [membre(ACTEUR), membre(CIBLE)], communityBudget: b.spend });

    expect(b.spend).not.toHaveBeenCalled();
    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'p-cible' }, data: { bannedAt: null, isActive: true, leftAt: null } });
  });
});

/**
 * #20890 — un retrait de la communauté commis ENTRE le verdict d'entrée et
 * l'écriture de la ligne `Participant` ne laisse pas l'entrant dans le salon :
 * la porte relit l'appartenance APRÈS avoir écrit (`confirmSalonEntry`) et
 * referme ce qu'elle vient de rouvrir, avant toute annonce. Les témoins
 * observent l'écriture de fermeture, pas le seul statut.
 */
describe('#20890 — débannir et restaurer revérifient l’appartenance après écriture', () => {
  const passerelle = () => {
    const joinUserToConversationRoom = jest.fn<any>().mockResolvedValue(undefined);
    const io = { to: jest.fn<any>(() => ({ emit: jest.fn<any>() })) };
    return { joinUserToConversationRoom, socketIO: { getManager: () => ({ getIO: () => io, joinUserToConversationRoom }) } };
  };

  it('débannir : une cible retirée de la communauté pendant le geste ne garde pas le salon — ligne rendue à son état d’avant, ni rejointe ni retour annoncé', async () => {
    const p = passerelle();
    const { verdict, prisma } = await debannir({ lignes: [membre(ACTEUR), membre(CIBLE)], retiresApresVerdict: [CIBLE], socketIO: p.socketIO });

    expect(verdict.genre).toBe('ok');
    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'p-cible' }, data: { bannedAt: null, isActive: true, leftAt: null } });
    expect(prisma.participant.updateMany).toHaveBeenCalledWith({
      where: { id: 'p-cible', isActive: true },
      data: { isActive: false, leftAt: CIBLE_BANNIE.leftAt },
    });
    expect(prisma.participant.update.mock.invocationCallOrder[0]).toBeLessThan(prisma.participant.updateMany.mock.invocationCallOrder[0]);
    expect(announceConversationLanguageChange).not.toHaveBeenCalled();
    expect(p.joinUserToConversationRoom).not.toHaveBeenCalled();
    expect(mockEmitMemberCount).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ membershipRestored: false }) }));
  });

  it('débannir : une cible restée membre garde le salon, est rebranchée et annoncée (contrôle)', async () => {
    const p = passerelle();
    const { prisma } = await debannir({ lignes: [membre(ACTEUR), membre(CIBLE)], socketIO: p.socketIO });

    expect(prisma.participant.updateMany).not.toHaveBeenCalled();
    expect(announceConversationLanguageChange).toHaveBeenCalledTimes(1);
    expect(p.joinUserToConversationRoom).toHaveBeenCalledWith(CIBLE, CONV_ID);
    expect(mockEmitMemberCount).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ membershipRestored: true }) }));
  });

  it('débannir : une relecture qui lève vaut un démenti (fail-closed)', async () => {
    const { prisma } = await debannir({ lignes: [membre(ACTEUR), membre(CIBLE)], relecturePanne: true });

    expect(prisma.participant.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p-cible', isActive: true } }));
    expect(announceConversationLanguageChange).not.toHaveBeenCalled();
  });

  it('débannir : le créateur de la communauté n’est pas relu', async () => {
    const { prisma } = await debannir({ lignes: [membre(ACTEUR), membre(CREATEUR)], cible: { ...CIBLE_BANNIE, userId: CREATEUR }, retiresApresVerdict: [CREATEUR] });

    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'p-cible' }, data: { bannedAt: null, isActive: true, leftAt: null } });
    expect(prisma.participant.updateMany).not.toHaveBeenCalled();
  });

  it('débannir : une admission qui ÉCRIT la cible membre ne relit rien (la réactivation défait le retrait)', async () => {
    const { prisma } = await debannir({ lignes: [membre(ACTEUR, 'moderator'), ancien(CIBLE)], retiresApresVerdict: [CIBLE] });

    expect(prisma.communityMember.updateMany).toHaveBeenCalled();
    expect(prisma.participant.updateMany).not.toHaveBeenCalled();
  });

  it('restaurer : un membre retiré pendant le geste ne retrouve pas le salon — 403, ligne rendue « supprimée pour moi »', async () => {
    const { res, prisma } = await restaurer({ lignes: [membre(ACTEUR)], retiresApresVerdict: [ACTEUR] });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('COMMUNITY_MEMBERS_ONLY');
    expect(prisma.participant.updateMany).toHaveBeenCalledWith({
      where: { id: 'p-acteur', isActive: true },
      data: { isActive: false, deletedForMe: new Date('2026-11-01') },
    });
    expect(announceConversationLanguageChange).not.toHaveBeenCalled();
  });

  it('#20930 — restaurer : la relecture de l’appartenance est en panne — 503 (réessayer), ligne rendue « supprimée pour moi »', async () => {
    const { res, prisma } = await restaurer({ lignes: [membre(ACTEUR)], relecturePanne: true });

    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('COMMUNITY_MEMBERSHIP_UNVERIFIABLE');
    expect(prisma.participant.updateMany).toHaveBeenCalledWith({
      where: { id: 'p-acteur', isActive: true },
      data: { isActive: false, deletedForMe: new Date('2026-11-01') },
    });
    expect(announceConversationLanguageChange).not.toHaveBeenCalled();
  });

  it('restaurer : le créateur de la communauté n’est pas relu', async () => {
    const { res, prisma } = await restaurer({ lignes: [], createur: ACTEUR, retiresApresVerdict: [ACTEUR] });

    expect(res.statusCode).toBe(200);
    expect(prisma.participant.updateMany).not.toHaveBeenCalled();
  });

  it('restaurer : un membre resté membre retrouve le salon, sans fermeture (contrôle)', async () => {
    const { res, prisma } = await restaurer({ lignes: [membre(ACTEUR)] });

    expect(res.statusCode).toBe(200);
    expect(prisma.participant.updateMany).not.toHaveBeenCalled();
  });
});

/**
 * #23654 — CHAQUE cause qui retient l'appartenance se DIT au modérateur. Le
 * bannissement est levé dans tous les cas ; sans `membershipWithheld`, le
 * modérateur lisait `membershipRestored: false` sans savoir s'il devait
 * réessayer, demander à un administrateur de la communauté, ou renoncer.
 */
describe('#23654 — débannir dit pourquoi le salon n’est pas rendu', () => {
  const retenue = (verdict: any) => (verdict.genre === 'ok' ? verdict.donnees : null);
  const budget = (allowed: boolean) => jest.fn(async () => ({ verdict: { allowed, retryAfter: allowed ? 0 : 60 }, rendre: jest.fn(async () => undefined) }));

  it.each([
    ['le modérateur n’est que membre de la communauté privée', { lignes: [membre(ACTEUR), ancien(CIBLE)] }, 'COMMUNITY_INVITE_FORBIDDEN'],
    ['la personne ne peut plus entrer (compte indisponible)', { lignes: [membre(ACTEUR, 'admin'), ancien(CIBLE)], vivants: [] }, 'COMMUNITY_PARTICIPANT_NOT_ADDABLE'],
    ['l’adhésion à la communauté lève', { lignes: [membre(ACTEUR, 'moderator'), ancien(CIBLE)], admissionPanne: true }, 'COMMUNITY_ADMISSION_FAILED'],
    ['la personne est retirée de la communauté pendant le geste', { lignes: [membre(ACTEUR), membre(CIBLE)], retiresApresVerdict: [CIBLE] }, 'COMMUNITY_MEMBERSHIP_WITHDRAWN'],
    ['la relecture de l’appartenance lève', { lignes: [membre(ACTEUR), membre(CIBLE)], relecturePanne: true }, 'COMMUNITY_MEMBERSHIP_UNVERIFIABLE'],
  ] as const)('%s : appartenance non rendue, la cause est dite', async (_cas, monde, code) => {
    const { verdict } = await debannir(monde as Monde);

    expect(retenue(verdict)).toEqual({
      participantId: 'p-cible',
      userId: CIBLE,
      membershipRestored: false,
      membershipWithheld: { code, message: expect.stringMatching(/^The ban is lifted/) },
    });
  });

  it('le budget des ajouts est épuisé : la cause dit aussi dans combien de secondes réessayer', async () => {
    const { verdict } = await debannir({ lignes: [membre(ACTEUR, 'moderator'), ancien(CIBLE)], communityBudget: budget(false) });

    expect(retenue(verdict)).toEqual({
      participantId: 'p-cible',
      userId: CIBLE,
      membershipRestored: false,
      membershipWithheld: { code: 'COMMUNITY_ADDITION_BUDGET_EXCEEDED', message: expect.stringMatching(/^The ban is lifted/), retryAfter: 60 },
    });
  });

  it('la conversation se clôt pendant le geste : la ligne rendue se referme à son état d’avant, ni rejointe ni retour annoncé, cause CONVERSATION_CLOSED', async () => {
    const joinUserToConversationRoom = jest.fn<any>().mockResolvedValue(undefined);
    const io = { to: jest.fn<any>(() => ({ emit: jest.fn<any>() })) };
    const socketIO = { getManager: () => ({ getIO: () => io, joinUserToConversationRoom }) };
    const { verdict, prisma } = await debannir({ communityId: null, lignes: [], closeApresVerdict: true, socketIO });

    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'p-cible' }, data: { bannedAt: null, isActive: true, leftAt: null } });
    expect(prisma.participant.updateMany).toHaveBeenCalledWith({
      where: { id: 'p-cible', isActive: true },
      data: { isActive: false, leftAt: CIBLE_BANNIE.leftAt },
    });
    expect(prisma.participant.update.mock.invocationCallOrder[0]).toBeLessThan(prisma.conversation.findUnique.mock.invocationCallOrder[0]);
    expect(announceConversationLanguageChange).not.toHaveBeenCalled();
    expect(joinUserToConversationRoom).not.toHaveBeenCalled();
    expect(mockEmitMemberCount).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ membershipRestored: false }) }));
    expect(retenue(verdict)).toEqual(expect.objectContaining({ membershipRestored: false, membershipWithheld: { code: 'CONVERSATION_CLOSED', message: expect.any(String) } }));
  });

  it('la relecture de la conversation lève : la ligne se referme (fail-closed), cause CONVERSATION_STATE_UNVERIFIABLE', async () => {
    const { verdict, prisma } = await debannir({ communityId: null, lignes: [], conversationIllisible: true });

    expect(prisma.participant.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p-cible', isActive: true } }));
    expect(announceConversationLanguageChange).not.toHaveBeenCalled();
    expect(retenue(verdict)).toEqual(expect.objectContaining({ membershipRestored: false, membershipWithheld: expect.objectContaining({ code: 'CONVERSATION_STATE_UNVERIFIABLE' }) }));
  });

  it('la conversation se clôt pendant le geste dans un salon de communauté : la cible n’entre pas dans la communauté et le débit est rendu', async () => {
    const rendre = jest.fn(async () => undefined);
    const spend = jest.fn(async () => ({ verdict: { allowed: true, retryAfter: 0 }, rendre }));
    const { verdict, prisma } = await debannir({ lignes: [membre(ACTEUR, 'admin'), ancien(CIBLE)], closeApresVerdict: true, communityBudget: spend });

    expect(spend).toHaveBeenCalled();
    expect(prisma.communityMember.updateMany).not.toHaveBeenCalled();
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
    expect(rendre).toHaveBeenCalledTimes(1);
    expect(retenue(verdict)).toEqual(expect.objectContaining({ membershipRestored: false, membershipWithheld: expect.objectContaining({ code: 'CONVERSATION_CLOSED' }) }));
  });

  it('la conversation est introuvable à la relecture : elle vaut close (fail-closed)', async () => {
    const { verdict, prisma } = await debannir({ communityId: null, lignes: [], conversationAbsente: true });

    expect(prisma.participant.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p-cible', isActive: true } }));
    expect(retenue(verdict)).toEqual(expect.objectContaining({ membershipRestored: false, membershipWithheld: expect.objectContaining({ code: 'CONVERSATION_CLOSED' }) }));
  });

  it('un salon rendu ne dit aucune cause (contrôle)', async () => {
    const { verdict, prisma } = await debannir({ lignes: [membre(ACTEUR), membre(CIBLE)] });

    expect(prisma.participant.updateMany).not.toHaveBeenCalled();
    expect(retenue(verdict)).toEqual({ participantId: 'p-cible', userId: CIBLE, membershipRestored: true });
  });

  it('une cible bannie après être partie n’avait rien à rendre : aucune cause, aucune relecture (contrôle)', async () => {
    const partieAvant = { ...CIBLE_BANNIE, leftAt: new Date('2026-10-01T10:00:00Z') };
    const { verdict, prisma } = await debannir({ lignes: [membre(ACTEUR), ancien(CIBLE)], cible: partieAvant, closeApresVerdict: true });

    expect(prisma.conversation.findUnique).not.toHaveBeenCalled();
    expect(retenue(verdict)).toEqual({ participantId: 'p-cible', userId: CIBLE, membershipRestored: false });
  });
});
