/**
 * #16639 — créer une conversation dans une communauté n'admet que ce que
 * l'appelant a le droit d'admettre.
 *
 * `POST /conversations` avec un `communityId` faisait entrer chaque
 * participant dans la communauté, et réactivait la ligne d'un retiré avec son
 * ancien rang : un simple membre réintégrait un administrateur retiré, ou
 * faisait entrer n'importe qui dans une communauté PRIVÉE. La réconciliation
 * suit désormais la loi de `POST …/invite` : droit d'inviter, compte vivant,
 * aucun blocage, et le rang repart de MEMBER.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { applyCommunityAdmission, planCommunityAdmission } from '../communityMembershipSync';
import { findManyIn } from '../../../__tests__/helpers/mongo-where';

type Ligne = { readonly id: string; readonly userId: string; readonly isActive: boolean };

const UN_PASSE = new Date('2026-10-01T00:00:00Z');
const COMMUNITY_ID = 'comm-1';
const MOI = 'moi';
const CREATEUR = 'createur';

function prismaDouble(lignes: readonly Ligne[], options: { readonly vivants?: readonly string[]; readonly bloques?: readonly string[] } = {}) {
  const vivants = new Set(options.vivants ?? ['u1', 'u2', 'u3', MOI, CREATEUR]);
  const bloques = new Set(options.bloques ?? []);
  return {
    communityMember: {
      findMany: jest.fn<any>(async (args: any) => lignes.filter((l) => args.where.userId.in.includes(l.userId))),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      createMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    user: {
      // Le double ÉVALUE le `where` contre des lignes à la forme NOMINALE de
      // production — ni `deletedAt` ni `deactivatedAt`, qu'aucune création de
      // compte n'écrit (#19799). Un double qui filtre sur son propre ensemble
      // accepte une clause d'égalité nue qui, en base, n'apparie personne.
      findMany: jest.fn<any>(async (args: any) => {
        const lignesUser = (args.where.id.in as string[]).map((id) => (
          vivants.has(id) ? { id, isActive: true } : { id, isActive: true, deactivatedAt: UN_PASSE }
        ));
        return findManyIn(lignesUser).findMany(args);
      }),
      findFirst: jest.fn<any>(async (args: any) => {
        const [moi, eux] = args.where.OR as [{ blockedUserIds: { hasSome: string[] } }, { id: { in: string[] } }];
        const touche = [...moi.blockedUserIds.hasSome, ...eux.id.in].some((id) => bloques.has(id));
        return touche ? { id: 'x' } : null;
      }),
    },
  };
}

function plan(prisma: ReturnType<typeof prismaDouble>, params: { readonly isPrivate?: boolean; readonly actorRole?: string | null; readonly participantIds: readonly string[]; readonly createdBy?: string }) {
  return planCommunityAdmission(prisma as never, {
    communityId: COMMUNITY_ID,
    actorId: MOI,
    createdBy: params.createdBy ?? CREATEUR,
    isPrivate: params.isPrivate ?? false,
    actorRole: params.actorRole === undefined ? 'member' : params.actorRole,
    participantIds: params.participantIds,
  });
}

const MOI_ACTIF: Ligne = { id: 'cm-moi', userId: MOI, isActive: true };

describe('planCommunityAdmission — qui entre dans la communauté', () => {
  it('communauté PUBLIQUE : un simple membre fait entrer un non-membre, en MEMBER', async () => {
    const prisma = prismaDouble([MOI_ACTIF]);
    const admission = await plan(prisma, { participantIds: ['u1'] });
    expect(admission.kind).toBe('admitted');
    await applyCommunityAdmission(prisma as never, COMMUNITY_ID, admission as never, () => undefined);
    expect(prisma.communityMember.createMany).toHaveBeenCalledWith({
      data: [{ communityId: COMMUNITY_ID, userId: 'u1', role: 'member' }],
    });
  });

  it('communauté PRIVÉE : un simple membre ne fait entrer personne', async () => {
    const prisma = prismaDouble([MOI_ACTIF]);
    expect(await plan(prisma, { isPrivate: true, participantIds: ['u1'] })).toEqual({ kind: 'refused', reason: 'invite-forbidden' });
  });

  it('communauté PRIVÉE : un simple membre ne RÉINTÈGRE pas un membre retiré', async () => {
    const prisma = prismaDouble([MOI_ACTIF, { id: 'cm-u1', userId: 'u1', isActive: false }]);
    expect(await plan(prisma, { isPrivate: true, participantIds: ['u1'] })).toEqual({ kind: 'refused', reason: 'invite-forbidden' });
    expect(prisma.communityMember.updateMany).not.toHaveBeenCalled();
  });

  it('communauté PRIVÉE : un simple membre crée librement avec des membres ACTIFS', async () => {
    const prisma = prismaDouble([MOI_ACTIF, { id: 'cm-u1', userId: 'u1', isActive: true }]);
    const admission = await plan(prisma, { isPrivate: true, participantIds: ['u1'] });
    expect(admission).toEqual({ kind: 'admitted', reactivations: [], creations: [] });
  });

  it.each(['admin', 'moderator'])('communauté PRIVÉE : un %s fait entrer un non-membre', async (role) => {
    const prisma = prismaDouble([MOI_ACTIF]);
    expect((await plan(prisma, { isPrivate: true, actorRole: role, participantIds: ['u1'] })).kind).toBe('admitted');
  });

  it('communauté PRIVÉE : son créateur fait entrer un non-membre', async () => {
    const prisma = prismaDouble([MOI_ACTIF]);
    expect((await plan(prisma, { isPrivate: true, createdBy: MOI, participantIds: ['u1'] })).kind).toBe('admitted');
  });

  it('un membre retiré revient en MEMBER, jamais avec son ancien rang', async () => {
    const prisma = prismaDouble([MOI_ACTIF, { id: 'cm-u1', userId: 'u1', isActive: false }]);
    const admission = await plan(prisma, { actorRole: 'admin', participantIds: ['u1'] });
    await applyCommunityAdmission(prisma as never, COMMUNITY_ID, admission as never, () => undefined);
    expect(prisma.communityMember.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['cm-u1'] }, isActive: false },
      data: { isActive: true, leftAt: null, role: 'member' },
    });
  });

  it('refuse un compte qui n\'est pas vivant (désactivé, supprimé, en attente)', async () => {
    const prisma = prismaDouble([MOI_ACTIF], { vivants: [MOI] });
    expect(await plan(prisma, { participantIds: ['u1'] })).toEqual({ kind: 'refused', reason: 'not-addable', attempted: 1 });
  });

  it('refuse un participant bloqué, dans un sens ou dans l\'autre', async () => {
    const prisma = prismaDouble([MOI_ACTIF], { bloques: ['u1'] });
    expect(await plan(prisma, { participantIds: ['u1'] })).toEqual({ kind: 'refused', reason: 'not-addable', attempted: 1 });
  });

  it('ne regarde ni le droit ni le compte d\'un participant déjà membre actif', async () => {
    const prisma = prismaDouble([MOI_ACTIF, { id: 'cm-u1', userId: 'u1', isActive: true }], { vivants: [MOI] });
    expect(await plan(prisma, { isPrivate: true, participantIds: ['u1'] })).toEqual({ kind: 'admitted', reactivations: [], creations: [] });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('le créateur de la communauté sans ligne active y revient ADMINISTRATEUR', async () => {
    const prisma = prismaDouble([{ id: 'cm-moi', userId: MOI, isActive: false }]);
    const admission = await plan(prisma, { createdBy: MOI, actorRole: null, participantIds: [] });
    await applyCommunityAdmission(prisma as never, COMMUNITY_ID, admission as never, () => undefined);
    expect(prisma.communityMember.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['cm-moi'] }, isActive: false },
      data: { isActive: true, leftAt: null, role: 'admin' },
    });
  });

  it('vérifie tout un lot en deux lectures, quel que soit le nombre de participants', async () => {
    const prisma = prismaDouble([MOI_ACTIF], { vivants: [MOI, 'u1', 'u2', 'u3'] });
    expect((await plan(prisma, { participantIds: ['u1', 'u2', 'u3'] })).kind).toBe('admitted');
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findFirst).toHaveBeenCalledTimes(1);
  });

  it('une paire en double (course) : la ligne ACTIVE fait foi, personne n\'est refusé à tort', async () => {
    const prisma = prismaDouble([MOI_ACTIF, { id: 'cm-u1-actif', userId: 'u1', isActive: true }, { id: 'cm-u1-vieux', userId: 'u1', isActive: false }]);
    expect(await plan(prisma, { isPrivate: true, participantIds: ['u1'] })).toEqual({ kind: 'admitted', reactivations: [], creations: [] });
  });

  it('n\'ouvre jamais une seconde ligne pour une paire qui en a une', async () => {
    const prisma = prismaDouble([MOI_ACTIF, { id: 'cm-u2', userId: 'u2', isActive: false }]);
    const admission = await plan(prisma, { participantIds: ['u2', 'u3'] });
    await applyCommunityAdmission(prisma as never, COMMUNITY_ID, admission as never, () => undefined);
    expect(prisma.communityMember.createMany).toHaveBeenCalledWith({
      data: [{ communityId: COMMUNITY_ID, userId: 'u3', role: 'member' }],
    });
    expect(prisma.communityMember.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('applyCommunityAdmission — createMany en P2002 (#16696)', () => {
  const p2002 = () => Object.assign(new Error('Unique constraint failed on the fields: (`communityId`, `userId`)'), { code: 'P2002' });

  type Relue = { readonly id: string; readonly userId: string; readonly isActive: boolean; readonly role?: string };

  function applyPrisma(options: {
    readonly relues: readonly Relue[];
    readonly createManyError?: unknown;
    readonly findManyResults?: readonly (readonly Relue[])[];
  }) {
    let findManyCalls = 0;
    return {
      communityMember: {
        findMany: jest.fn<any>(async (args: any) => {
          const batch = options.findManyResults?.[findManyCalls] ?? options.relues;
          findManyCalls += 1;
          return batch.filter((row) => args.where.userId.in.includes(row.userId));
        }),
        findFirst: jest.fn<any>(async (args: any) => options.relues.find((row) => row.userId === args.where.userId) ?? null),
        updateMany: jest.fn<any>(async (args: any) => ({ count: args.where.id.in.length })),
        createMany: jest.fn<any>(async () => {
          if (options.createManyError) throw options.createManyError;
          return { count: 0 };
        }),
        create: jest.fn<any>(async ({ data }: any) => ({ id: `cm-new-${data.userId}`, ...data, isActive: true })),
      },
      communityJoinRequest: {
        updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      },
    };
  }

  it('active gagnante ignorée, inactive réactivée par rang, absente recréée une à une, annonce limitée à l’écrit', async () => {
    const prisma = applyPrisma({
      relues: [
        { id: 'cm-active', userId: 'u-active', isActive: true, role: 'admin' },
        { id: 'cm-inactive-member', userId: 'u-inactive-member', isActive: false },
        { id: 'cm-inactive-admin', userId: 'u-inactive-admin', isActive: false },
      ],
      createManyError: p2002(),
    });
    const announced: unknown[] = [];
    const admission = {
      kind: 'admitted' as const,
      reactivations: [],
      creations: [
        { userId: 'u-active', role: 'member' as const, via: 'invited' as const },
        { userId: 'u-inactive-member', role: 'member' as const, via: 'invited' as const },
        { userId: 'u-inactive-admin', role: 'admin' as const, via: 'self' as const },
        { userId: 'u-absent', role: 'member' as const, via: 'invited' as const },
      ],
    };

    const written = await applyCommunityAdmission(prisma as never, COMMUNITY_ID, admission, (changes) => announced.push(...changes));

    expect(prisma.communityMember.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.communityMember.findMany).toHaveBeenCalled();
    expect(prisma.communityMember.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['cm-inactive-admin'] }, isActive: false },
      data: { isActive: true, leftAt: null, role: 'admin' },
    });
    expect(prisma.communityMember.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['cm-inactive-member'] }, isActive: false },
      data: { isActive: true, leftAt: null, role: 'member' },
    });
    expect(prisma.communityMember.create).toHaveBeenCalledTimes(1);
    expect(prisma.communityMember.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ communityId: COMMUNITY_ID, userId: 'u-absent', role: 'member' }),
    });
    expect(written.map((entrant) => entrant.userId).sort()).toEqual(['u-absent', 'u-inactive-admin', 'u-inactive-member']);
    expect(announced).toHaveLength(3);
    expect((announced as readonly { userId: string }[]).map((change) => change.userId).sort()).toEqual([
      'u-absent',
      'u-inactive-admin',
      'u-inactive-member',
    ]);
  });

  it('une erreur autre que l’unicité sur createMany remonte, sans relecture ni annonce', async () => {
    const failure = Object.assign(new Error('database down'), { code: 'P1001' });
    const prisma = applyPrisma({ relues: [], createManyError: failure });
    const announce = jest.fn<any>();

    await expect(
      applyCommunityAdmission(prisma as never, COMMUNITY_ID, {
        kind: 'admitted',
        reactivations: [],
        creations: [{ userId: 'u1', role: 'member', via: 'invited' }],
      } as never, announce),
    ).rejects.toBe(failure);

    expect(prisma.communityMember.findMany).not.toHaveBeenCalled();
    expect(prisma.communityMember.create).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
  });

  it('une recréation perdante en P2002 se relit à son tour : la gagnante active n’est pas annoncée', async () => {
    const prisma = applyPrisma({
      relues: [{ id: 'cm-u1', userId: 'u1', isActive: true }],
      createManyError: p2002(),
      findManyResults: [[], [{ id: 'cm-u1', userId: 'u1', isActive: true }]],
    });
    // Premier `create` de secours : course perdue ; le second, pour u2, réussit.
    prisma.communityMember.create
      .mockRejectedValueOnce(p2002())
      .mockImplementation(async ({ data }: any) => ({ id: `cm-new-${data.userId}`, ...data, isActive: true }));
    const announced: unknown[] = [];

    const written = await applyCommunityAdmission(
      prisma as never,
      COMMUNITY_ID,
      {
        kind: 'admitted',
        reactivations: [],
        creations: [
          { userId: 'u1', role: 'member', via: 'invited' },
          { userId: 'u2', role: 'member', via: 'invited' },
        ],
      } as never,
      (changes) => announced.push(...changes),
    );

    expect(prisma.communityMember.create).toHaveBeenCalledTimes(2);
    expect(written.map((entrant) => entrant.userId)).toEqual(['u2']);
    expect((announced as readonly { userId: string }[]).map((change) => change.userId)).toEqual(['u2']);
  });
});
