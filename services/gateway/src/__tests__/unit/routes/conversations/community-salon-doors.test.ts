/**
 * #16695 — les TROIS portes qui ajoutent quelqu'un à un salon déjà rattaché à
 * une communauté appliquent la loi de la communauté (`planSalonEntry`) :
 * `POST /conversations/:id/invite`, `POST /conversations/:id/participants`
 * et la jonction par lien (`POST /links/:key/members`, cœur partagé avec
 * `POST /conversations/join/:linkId` et `POST /anonymous/join/:linkId`).
 *
 * La loi elle-même a ses témoins (`community-salon-entry.test.ts`) ; ici on
 * prouve que chaque porte la CONSULTE avant d'écrire, et écrit l'admission
 * qu'elle rend.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockResolveConversationId = jest.fn<any>();

jest.mock('../../../../services/messaging/messageRequests', () => ({
  ...jest.requireActual<object>('../../../../services/messaging/messageRequests'),
  decideOpenings: jest.fn(async () => new Map()),
  decideDirectOpening: jest.fn(async () => ({ kind: 'direct' })),
}));
jest.mock('../../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: any[]) => mockResolveConversationId(...args),
}));
jest.mock('../../../../utils/participant-lookup-cache', () => ({ invalidateParticipantLookup: jest.fn<any>() }));
jest.mock('../../../../socketio/emitConversationMemberCount', () => ({ emitConversationMemberCountEvent: jest.fn<any>() }));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));
jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn<any>().mockReturnValue({ error: jest.fn<any>(), info: jest.fn<any>(), warn: jest.fn<any>(), debug: jest.fn<any>() }) },
}));
jest.mock('../../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: { child: jest.fn<any>().mockReturnValue({ error: jest.fn<any>(), info: jest.fn<any>(), warn: jest.fn<any>(), debug: jest.fn<any>() }) },
}));
jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({
    resolveForTarget: jest.fn<any>(async () => ({ showOnline: false, showLastSeenTimestamp: false })),
  }),
}));

import Fastify, { type FastifyRequest } from 'fastify';
import { activeMembersAsked } from '../../../helpers/community-activity-asked';
import { registerParticipantWriteRoutes } from '../../../../routes/conversations/participants-writes';
import { registerSharingRoutes } from '../../../../routes/conversations/sharing';
import { registerLinkAdmissionRoutes } from '../../../../routes/conversations/link-admission';

const CONV_ID = '507f1f77bcf86cd799439011';
const ACTOR = '507f1f77bcf86cd799439022';
const BOB = '507f1f77bcf86cd799439033';
const COMMUNITY = '507f1f77bcf86cd799439044';
const CREATEUR = '507f1f77bcf86cd7994390c0';

type Ligne = { readonly userId: string; readonly role: string; readonly leftAt: Date | null };
/** `retiresApresVerdict` (#16711) : retirés de la communauté entre le verdict d'entrée et la revérification. */
type Monde = { readonly communityId?: string | null; readonly isPrivate?: boolean; readonly lignes: readonly Ligne[]; readonly retiresApresVerdict?: readonly string[]; readonly relectureEnPanne?: readonly string[]; readonly admissionLeve?: boolean; readonly ancienneLigne?: AncienneLigne; readonly rejointeEchoue?: 'banned' | 'vanished'; readonly creationLeve?: boolean; readonly profilLeve?: boolean; readonly sortieConcurrente?: boolean };
/**
 * #20933 — Bob a déjà une ligne `Participant` inactive dans le salon (départ, peut-être « supprimé pour moi ») :
 * la porte la RÉINTÈGRE (`rejoin`). `rejointeEchoue` : l'écriture de la réintégration ne s'apparie plus
 * (P2025 ; bannie ou disparue). `creationLeve` / `profilLeve` : la création de la ligne ou la lecture
 * du profil de l'entrant lève.
 */
type AncienneLigne = { readonly id: string; readonly leftAt: Date; readonly deletedForMe: Date | null; readonly avant: Readonly<Record<string, unknown>> };
/**
 * #20951 — ce que la ligne portait aussi AVANT la porte : Bob était ADMIN du salon, sa borne d'historique
 * était posée, il était rattaché à un AUTRE lien et sa langue de ligne était l'espagnol. Une porte démentie
 * ne doit rien en laisser écrasé : une restauration ultérieure ranimerait ce que la porte a écrit.
 */
const AVANT_BOB = {
  type: 'user',
  displayName: 'Bob d’avant',
  avatar: 'https://cdn/bob-avant.png',
  role: 'admin',
  language: 'es',
  permissions: { canSendMessages: true, canSendFiles: false, canSendImages: true, canSendVideos: false, canSendAudios: false, canSendLocations: false, canSendLinks: false, canViewHistory: false },
  shareLinkId: '507f1f77bcf86cd7994390aa',
  historyVisibleFrom: new Date('2026-04-15T10:00:00Z'),
  messageRequestAt: null,
  messageRequestRisk: null,
  messageRequestFromId: null,
};
const ANCIENNE: AncienneLigne = { id: 'p-bob-ancien', leftAt: new Date('2026-05-01T10:00:00Z'), deletedForMe: new Date('2026-05-02T10:00:00Z'), avant: AVANT_BOB };
const ligneAncienne = (a: AncienneLigne) => ({ ...a.avant, id: a.id, conversationId: CONV_ID, userId: BOB, isActive: false, bannedAt: null, joinedAt: new Date('2026-01-01'), leftAt: a.leftAt, deletedForMe: a.deletedForMe });
const p2025 = () => Object.assign(new Error('Record to update not found'), { code: 'P2025' });
/** La ligne réintégrée puis démentie est-elle rendue À SON ÉTAT D'AVANT (#20933) ? */
const ligneRendueAvant = (prisma: any, a: AncienneLigne) => prisma.participant.updateMany.mock.calls.some(([args]: any) =>
  args.where.id === a.id && args.where.isActive === true && args.data.isActive === false
  && args.data.leftAt?.getTime() === a.leftAt.getTime() && (args.data.deletedForMe?.getTime() ?? null) === (a.deletedForMe?.getTime() ?? null)
  && memesColonnes(args.data, a.avant));
/** #20951 — chaque colonne d'avant est-elle rendue telle quelle (rang, droits, borne d'historique, lien, langue) ? */
const memesColonnes = (data: Record<string, unknown>, avant: Readonly<Record<string, unknown>>) =>
  Object.entries(avant).every(([cle, valeur]) => JSON.stringify(data[cle]) === JSON.stringify(valeur));
const rejointe = (monde: Monde) => async (a: any) => {
  if (monde.rejointeEchoue) throw p2025();
  return { id: a.where.id, userId: BOB, displayName: 'Bob', user: bob, ...a.data };
};
const relectureRejointe = (monde: Monde) => async () => (monde.rejointeEchoue === 'banned' ? { bannedAt: new Date() } : null);
/**
 * #20993 — `sortieConcurrente` : la sortie de la communauté a déjà refermé la ligne rallumée quand la porte
 * la retire, donc sa fermeture ne s'apparie plus (`count: 0`) et la porte repose l'état d'avant sur une
 * ligne restée inactive.
 */
const fermetures = (monde: Monde) => jest.fn<any>(async (a: any) => ({ count: monde.sortieConcurrente && a.where.isActive === true ? 0 : 1 }));
/** Les écritures de `restoreBefore` sur la ligne d'avant, celles qui ne visent qu'une ligne inactive. */
const reposes = (prisma: any, a: AncienneLigne) => prisma.participant.updateMany.mock.calls
  .map(([args]: any) => args).filter((args: any) => args.where.id === a.id && args.where.isActive === false);
/** #20993 — l'empreinte de ce que la porte a écrit : seul ce qu'elle a écrit est repris, jamais un passage suivant. */
const empreinte = (shareLinkId: string | null) => ({ type: 'user', role: 'member', language: 'fr', shareLinkId });
/** `admissionLeve` (#20900) : l'écriture de l'adhésion à la communauté lève après celle de la ligne `Participant`. */

const membre = (userId: string, role = 'member'): Ligne => ({ userId, role, leftAt: null });

/** La ligne `Participant` écrite pour Bob s'est-elle refermée (#16711) ? */
const ligneRefermee = (prisma: any, participantId: string) => prisma.participant.updateMany.mock.calls.some(([args]: any) =>
  args.where.id === participantId && args.where.isActive === true && args.data.isActive === false && args.data.leftAt instanceof Date);

/** La communauté, ses lignes, et la vérification « compte vivant sans blocage ». */
function communityDouble(monde: Monde) {
  return {
    community: {
      findFirst: jest.fn<any>(async (args: any) => {
        if (args.where.id !== COMMUNITY) return null;
        const where = args.select.members.where;
        return {
          createdBy: CREATEUR,
          isPrivate: monde.isPrivate ?? true,
          deletedAt: null,
          members: monde.lignes.filter((l) => l.userId === where.userId && (l.leftAt === null) === activeMembersAsked(where)),
        };
      }),
    },
    communityMember: {
      findMany: jest.fn<any>(async (args: any) => monde.lignes
        .filter((l) => args.where.userId.in.includes(l.userId))
        .map((l) => ({ id: `cm-${l.userId}`, ...l }))),
      findFirst: jest.fn<any>(async (args: any) => {
        if ((monde.relectureEnPanne ?? []).includes(args.where.userId)) throw new Error('communityMember.findFirst down');
        if ((monde.retiresApresVerdict ?? []).includes(args.where.userId)) return null;
        const ligne = monde.lignes.find((l) => l.userId === args.where.userId && (l.leftAt === null) === activeMembersAsked(args.where));
        return ligne ? { id: `cm-${ligne.userId}` } : null;
      }),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      createMany: jest.fn<any>(async () => {
        if (monde.admissionLeve) throw new Error('communityMember.createMany down');
        return { count: 1 };
      }),
    },
  };
}

/** L'usage du lien consommé par une entrée démentie a-t-il été rendu (#20900) ? */
const usageRendu = (prisma: any) => prisma.conversationShareLink.updateMany.mock.calls.some(([args]: any) =>
  args.data?.currentUses?.decrement === 1);

const bob = { id: BOB, username: 'bob', displayName: 'Bob', firstName: 'Bob', lastName: 'B', avatar: null, systemLanguage: 'fr', deactivatedAt: null };

// ─── POST /conversations/:id/participants ────────────────────────────────────

async function ajouter(monde: Monde, payload: Record<string, unknown> = { userId: BOB }) {
  const rows: any[] = [{ id: 'p-actor', conversationId: CONV_ID, userId: ACTOR, role: 'admin', isActive: true, bannedAt: null, type: 'user', displayName: 'Demo' }, ...(monde.ancienneLigne ? [ligneAncienne(monde.ancienneLigne)] : [])];
  const prisma: any = {
    ...communityDouble(monde),
    conversation: {
      findUnique: jest.fn<any>(async () => ({ isActive: true, closedAt: null, communityId: monde.communityId === undefined ? COMMUNITY : monde.communityId })),
      update: jest.fn<any>().mockResolvedValue(undefined),
    },
    participant: {
      findFirst: jest.fn<any>(async (a: any) => (a?.select?.bannedAt ? relectureRejointe(monde)() : rows.find((r) => r.userId === a?.where?.userId && r.isActive) ?? null)),
      findMany: jest.fn<any>(async (a: any) => rows.filter((r) => typeof a?.where?.userId !== 'string' || r.userId === a.where.userId)),
      create: jest.fn<any>(async (a: any) => ({ id: 'p-bob', isActive: true, ...a.data })),
      update: jest.fn<any>(rejointe(monde)),
      updateMany: fermetures(monde),
    },
    user: {
      findMany: jest.fn<any>(async (a: any) => (a?.where?.id?.in ?? []).map((id: string) => ({ id }))),
      findFirst: jest.fn<any>(async (a: any) => (a?.where?.OR ? null : bob)),
    },
    message: { create: jest.fn<any>(async (a: any) => ({ id: 'sys-1', createdAt: new Date(), ...a.data })) },
  };
  const chainable: any = { emit: jest.fn<any>() };
  chainable.to = jest.fn<any>(() => chainable);
  const app = Fastify({ logger: false });
  (app as any).prisma = prisma;
  (app as any).notificationService = {
    createAddedToConversationNotification: jest.fn<any>().mockResolvedValue(undefined),
    createMemberJoinedNotificationsBatch: jest.fn<any>().mockResolvedValue(0),
  };
  (app as any).socketIOHandler = {
    getManager: jest.fn<any>().mockReturnValue({
      getIO: jest.fn<any>().mockReturnValue(chainable),
      joinUserToConversationRoom: jest.fn<any>().mockResolvedValue(undefined),
      broadcastMessage: jest.fn<any>().mockResolvedValue(undefined),
    }),
  };
  const requiredAuth = async (req: any) => {
    req.authContext = { type: 'user', userId: ACTOR, isAuthenticated: true, registeredUser: { id: ACTOR, role: 'USER' } };
  };
  registerParticipantWriteRoutes(app as any, prisma, requiredAuth, { recordActivity: jest.fn<any>().mockResolvedValue(undefined) } as never);
  await app.ready();
  try {
    const single = await app.inject({ method: 'POST', url: `/conversations/${CONV_ID}/participants`, payload });
    return { single, prisma };
  } finally {
    await app.close();
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  mockResolveConversationId.mockResolvedValue(CONV_ID);
});

describe('#16695 — POST /conversations/:id/participants', () => {
  it('un modérateur de salon, simple membre de la communauté privée, n’y fait pas entrer un non-membre : 403, rien d’écrit', async () => {
    const { single, prisma } = await ajouter({ lignes: [membre(ACTOR)] });
    expect(single.statusCode).toBe(403);
    expect(single.json().code).toBe('COMMUNITY_INVITE_FORBIDDEN');
    expect(prisma.participant.create).not.toHaveBeenCalled();
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
  });

  it('un admin de la communauté l’y fait entrer : salon ET communauté', async () => {
    const { single, prisma } = await ajouter({ lignes: [membre(ACTOR, 'admin')] });
    expect(single.statusCode).toBe(200);
    expect(prisma.participant.create).toHaveBeenCalled();
    expect(prisma.communityMember.createMany).toHaveBeenCalledWith({ data: [{ id: expect.any(String), communityId: COMMUNITY, userId: BOB, role: 'member' }] });
  });

  it('un membre actif de la communauté entre par un simple membre, sans écriture de communauté', async () => {
    const { single, prisma } = await ajouter({ lignes: [membre(ACTOR), membre(BOB)] });
    expect(single.statusCode).toBe(200);
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
    expect(prisma.communityMember.updateMany).not.toHaveBeenCalled();
  });

  it('#16711, #20930 — retiré de la communauté pendant l’ajout : la ligne se referme, et le refus dit COMMUNITY_MEMBERS_ONLY (l’appelant EST admin)', async () => {
    const { single, prisma } = await ajouter({ lignes: [membre(ACTOR), membre(BOB)], retiresApresVerdict: [BOB] });
    expect(single.statusCode).toBe(403);
    expect(single.json().code).toBe('COMMUNITY_MEMBERS_ONLY');
    expect(ligneRefermee(prisma, 'p-bob')).toBe(true);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('#20930 — la relecture de l’appartenance est en panne : 503 (réessayer), la ligne se referme, rien ne s’annonce', async () => {
    const { single, prisma } = await ajouter({ lignes: [membre(ACTOR), membre(BOB)], relectureEnPanne: [BOB] });
    expect(single.statusCode).toBe(503);
    expect(single.json().code).toBe('COMMUNITY_MEMBERSHIP_UNVERIFIABLE');
    expect(ligneRefermee(prisma, 'p-bob')).toBe(true);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('#20930 — la forme en lot dit, par personne, la course et la panne sans les confondre avec un refus d’inviter', async () => {
    const course = await ajouter({ lignes: [membre(ACTOR), membre(BOB)], retiresApresVerdict: [BOB] }, { userIds: [BOB] });
    const panne = await ajouter({ lignes: [membre(ACTOR), membre(BOB)], relectureEnPanne: [BOB] }, { userIds: [BOB] });
    expect(course.single.statusCode).toBe(200);
    expect(course.single.json().data.results).toEqual([expect.objectContaining({ userId: BOB, outcome: 'not-community-member' })]);
    expect(ligneRefermee(course.prisma, 'p-bob')).toBe(true);
    expect(panne.single.statusCode).toBe(200);
    expect(panne.single.json().data.results).toEqual([expect.objectContaining({ userId: BOB, outcome: 'unavailable' })]);
    expect(ligneRefermee(panne.prisma, 'p-bob')).toBe(true);
    expect(panne.prisma.message.create).not.toHaveBeenCalled();
  });

  it('#20900 — l’adhésion à la communauté lève après l’écriture : la ligne se referme, rien ne s’annonce', async () => {
    const { single, prisma } = await ajouter({ lignes: [membre(ACTOR, 'admin')], admissionLeve: true });
    expect(single.statusCode).toBe(500);
    expect(prisma.participant.create).toHaveBeenCalled();
    expect(ligneRefermee(prisma, 'p-bob')).toBe(true);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('#20933 — une réintégration démentie rend la ligne à son état d’avant : « supprimé pour moi » reste restaurable', async () => {
    const { single, prisma } = await ajouter({ lignes: [membre(ACTOR), membre(BOB)], retiresApresVerdict: [BOB], ancienneLigne: ANCIENNE });
    expect(single.statusCode).toBe(403);
    expect(prisma.participant.create).not.toHaveBeenCalled();
    expect(ligneRendueAvant(prisma, ANCIENNE)).toBe(true);
  });

  it('#20933 — une réintégration dont l’adhésion lève rend la ligne à son état d’avant', async () => {
    const { single, prisma } = await ajouter({ lignes: [membre(ACTOR, 'admin')], admissionLeve: true, ancienneLigne: ANCIENNE });
    expect(single.statusCode).toBe(500);
    expect(ligneRendueAvant(prisma, ANCIENNE)).toBe(true);
  });

  it('#20993 — une réintégration admise efface le lien d’un passage précédent : un ajout n’est pas une arrivée par lien', async () => {
    const { single, prisma } = await ajouter({ lignes: [membre(ACTOR), membre(BOB)], ancienneLigne: ANCIENNE });
    expect(single.statusCode).toBe(200);
    expect(prisma.participant.update.mock.calls[0][0].data.shareLinkId).toBeNull();
  });

  it('#20993 — la sortie a déjà refermé la ligne : l’état d’avant ne se repose que sur ce que CET ajout a écrit', async () => {
    const { single, prisma } = await ajouter({ lignes: [membre(ACTOR), membre(BOB)], retiresApresVerdict: [BOB], ancienneLigne: ANCIENNE, sortieConcurrente: true });
    expect(single.statusCode).toBe(403);
    const ecritures = reposes(prisma, ANCIENNE);
    expect(ecritures.length).toBeGreaterThan(0);
    for (const args of ecritures) expect(args.where).toEqual(expect.objectContaining({ id: ANCIENNE.id, isActive: false, ...empreinte(null) }));
  });

  it('une communauté publique est inchangée', async () => {
    const { single, prisma } = await ajouter({ isPrivate: false, lignes: [membre(ACTOR)] });
    expect(single.statusCode).toBe(200);
    expect(prisma.communityMember.findMany).not.toHaveBeenCalled();
  });

  it('un salon hors communauté ne lit aucune communauté', async () => {
    const { single, prisma } = await ajouter({ communityId: null, lignes: [] });
    expect(single.statusCode).toBe(200);
    expect(prisma.community.findFirst).not.toHaveBeenCalled();
  });
});

// ─── POST /conversations/:id/invite ──────────────────────────────────────────

async function inviter(monde: Monde) {
  let handler: any;
  const prisma: any = {
    ...communityDouble(monde),
    conversation: {
      findUnique: jest.fn<any>().mockResolvedValue({
        id: CONV_ID, title: 'Salon', type: 'group', isActive: true, closedAt: null, communityId: COMMUNITY,
      }),
      update: jest.fn<any>().mockResolvedValue(undefined),
    },
    user: {
      findMany: jest.fn<any>(async (a: any) => (a?.where?.id?.in ?? []).map((id: string) => ({ id }))),
      // #4557 — l'admission partagée lit l'invité par `findFirst({ where: { id } })`.
      findFirst: jest.fn<any>(async (a: any) => (a?.where?.id === BOB ? bob : null)),
      findUnique: jest.fn<any>().mockResolvedValue(bob),
    },
    participant: {
      findMany: jest.fn<any>().mockResolvedValue(monde.ancienneLigne ? [ligneAncienne(monde.ancienneLigne)] : []),
      findFirst: jest.fn<any>(async (a: any) => (a.where.userId === ACTOR ? { id: 'p-actor', userId: ACTOR, role: 'admin', displayName: 'Demo' } : relectureRejointe(monde)())),
      create: jest.fn<any>().mockResolvedValue({ id: 'p-bob', userId: BOB, displayName: 'Bob', user: bob }),
      findUnique: jest.fn<any>().mockResolvedValue({ id: 'p-bob', userId: BOB, displayName: 'Bob', anonymousSession: null, user: bob }),
      update: jest.fn<any>(rejointe(monde)),
      updateMany: fermetures(monde),
    },
    message: { create: jest.fn<any>(async ({ data }: any) => ({ id: 'sys-1', createdAt: new Date(), ...data })) },
  };
  const fastify = {
    prisma,
    notificationService: {
      createConversationInviteNotification: jest.fn<any>().mockResolvedValue(undefined),
      createAddedToConversationNotification: jest.fn<any>().mockResolvedValue(undefined),
      createMemberJoinedNotificationsBatch: jest.fn<any>().mockResolvedValue(0),
    },
    socketIOHandler: { getManager: jest.fn<any>().mockReturnValue({ joinUserToConversationRoom: jest.fn<any>().mockResolvedValue(undefined), broadcastMessage: jest.fn<any>().mockResolvedValue(undefined) }) },
    get: jest.fn<any>(),
    patch: jest.fn<any>(),
    post: jest.fn<any>((path: string, _o: unknown, h: any) => { if (path.includes('invite')) handler = h; }),
  };
  registerSharingRoutes(fastify as never, prisma as never, { recordActivity: jest.fn<any>().mockResolvedValue(undefined) } as never);
  const reply: any = {};
  reply.status = jest.fn<any>(() => reply);
  reply.code = jest.fn<any>(() => reply);
  reply.send = jest.fn<any>(() => reply);
  await handler(
    { params: { id: CONV_ID }, body: { userId: BOB }, authContext: { type: 'user', userId: ACTOR, isAuthenticated: true, registeredUser: { id: ACTOR, role: 'USER' } } },
    reply,
  );
  const statut = reply.status.mock.calls.at(-1)?.[0] ?? reply.code.mock.calls.at(-1)?.[0] ?? 200;
  return { statut, corps: reply.send.mock.calls.at(-1)?.[0], prisma };
}

describe('#16695 — POST /conversations/:id/invite', () => {
  it('#16711 — retiré de la communauté pendant l’invitation : 403 COMMUNITY_MEMBERS_ONLY, la ligne se referme, rien ne s’annonce', async () => {
    const { statut, corps, prisma } = await inviter({ lignes: [membre(ACTOR), membre(BOB)], retiresApresVerdict: [BOB] });
    expect(statut).toBe(403);
    expect(corps.code).toBe('COMMUNITY_MEMBERS_ONLY');
    expect(ligneRefermee(prisma, 'p-bob')).toBe(true);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('#20930 — la relecture de l’appartenance est en panne pendant l’invitation : 503, la ligne se referme, rien ne s’annonce', async () => {
    const { statut, corps, prisma } = await inviter({ lignes: [membre(ACTOR), membre(BOB)], relectureEnPanne: [BOB] });
    expect(statut).toBe(503);
    expect(corps.code).toBe('COMMUNITY_MEMBERSHIP_UNVERIFIABLE');
    expect(ligneRefermee(prisma, 'p-bob')).toBe(true);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('un membre resté actif est invité sans relecture démentie', async () => {
    const { statut, prisma } = await inviter({ lignes: [membre(ACTOR), membre(BOB)] });
    expect(statut).toBe(200);
    expect(prisma.participant.updateMany).not.toHaveBeenCalled();
  });

  it('un simple membre de la communauté privée n’y invite pas un non-membre : 403, rien d’écrit', async () => {
    const { statut, corps, prisma } = await inviter({ lignes: [membre(ACTOR)] });
    expect(statut).toBe(403);
    expect(corps.code).toBe('COMMUNITY_INVITE_FORBIDDEN');
    expect(prisma.participant.create).not.toHaveBeenCalled();
  });

  it('un modérateur de la communauté l’y invite : salon ET communauté', async () => {
    const { statut, prisma } = await inviter({ lignes: [membre(ACTOR, 'moderator')] });
    expect(statut).toBe(200);
    expect(prisma.participant.create).toHaveBeenCalled();
    expect(prisma.communityMember.createMany).toHaveBeenCalledWith({ data: [{ id: expect.any(String), communityId: COMMUNITY, userId: BOB, role: 'member' }] });
  });

  it('#20993 — une réintégration admise efface le lien d’un passage précédent : une invitation n’est pas une arrivée par lien', async () => {
    const { statut, prisma } = await inviter({ lignes: [membre(ACTOR), membre(BOB)], ancienneLigne: ANCIENNE });
    expect(statut).toBe(200);
    expect(prisma.participant.update.mock.calls[0][0].data.shareLinkId).toBeNull();
  });

  it('#20993 — la sortie a déjà refermé la ligne : l’état d’avant ne se repose que sur ce que CETTE invitation a écrit', async () => {
    const { statut, prisma } = await inviter({ lignes: [membre(ACTOR), membre(BOB)], retiresApresVerdict: [BOB], ancienneLigne: ANCIENNE, sortieConcurrente: true });
    expect(statut).toBe(403);
    const ecritures = reposes(prisma, ANCIENNE);
    expect(ecritures.length).toBeGreaterThan(0);
    for (const args of ecritures) expect(args.where).toEqual(expect.objectContaining({ id: ANCIENNE.id, isActive: false, ...empreinte(null) }));
  });

  it('#20933 — une réintégration démentie rend la ligne à son état d’avant : « supprimé pour moi » reste restaurable', async () => {
    const { statut, corps, prisma } = await inviter({ lignes: [membre(ACTOR), membre(BOB)], retiresApresVerdict: [BOB], ancienneLigne: ANCIENNE });
    expect(statut).toBe(403);
    expect(corps.code).toBe('COMMUNITY_MEMBERS_ONLY');
    expect(prisma.participant.create).not.toHaveBeenCalled();
    expect(ligneRendueAvant(prisma, ANCIENNE)).toBe(true);
  });

  it('#20900 — l’adhésion à la communauté lève après l’écriture : la ligne se referme, rien ne s’annonce', async () => {
    const { statut, prisma } = await inviter({ lignes: [membre(ACTOR, 'moderator')], admissionLeve: true });
    expect(statut).toBe(500);
    expect(ligneRefermee(prisma, 'p-bob')).toBe(true);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });
});

// ─── Jonction par lien ───────────────────────────────────────────────────────

const shareLink = {
  id: '507f1f77bcf86cd7994390aa', linkId: 'mshy_link', identifier: 'lien', conversationId: CONV_ID, createdBy: ACTOR,
  isActive: true, expiresAt: null, maxUses: null, currentUses: 0, maxConcurrentUsers: null, currentConcurrentUsers: 0,
  maxUniqueSessions: null, currentUniqueSessions: 0, requireAccount: false, requireNickname: false, requireEmail: false,
  requireBirthday: false, allowedCountries: [], allowedLanguages: [], allowedIpRanges: [],
  allowAnonymousMessages: true, allowAnonymousFiles: false, allowAnonymousImages: false, allowViewHistory: false,
  conversation: { id: CONV_ID, title: 'Salon', type: 'group', isActive: true, closedAt: null, communityId: COMMUNITY },
};

async function rejoindreParLien(monde: Monde, identite: 'registered' | 'guest') {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const prisma: any = {
    ...communityDouble(monde),
    conversationShareLink: {
      findFirst: jest.fn<any>().mockResolvedValue(shareLink),
      findUnique: jest.fn<any>().mockResolvedValue(shareLink),
      update: jest.fn<any>().mockResolvedValue({}),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
    },
    user: {
      findUnique: jest.fn<any>(async () => {
        if (monde.profilLeve) throw new Error('user.findUnique down');
        return { displayName: 'Bob', username: 'bob' };
      }),
      findMany: jest.fn<any>(async (a: any) => (a?.where?.id?.in ?? []).map((id: string) => ({ id }))),
      findFirst: jest.fn<any>().mockResolvedValue(null),
    },
    participant: {
      findFirst: jest.fn<any>(async (a: any) => (a?.select?.bannedAt ? relectureRejointe(monde)() : null)),
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue(monde.ancienneLigne ? [ligneAncienne(monde.ancienneLigne)] : []),
      create: jest.fn<any>(async ({ data }: any) => {
        if (monde.creationLeve) throw new Error('participant.create down');
        return { id: 'participant-1', avatar: null, ...data };
      }),
      update: jest.fn<any>(async (a: any) => ({ avatar: null, ...(await rejointe(monde)(a)) })),
      updateMany: fermetures(monde),
    },
    anonymousSession: { create: jest.fn<any>(async ({ data }: any) => ({ id: 'session-1', ...data })) },
    message: { create: jest.fn<any>().mockResolvedValue({ id: 'msg-1' }) },
  };
  app.decorate('prisma', prisma as never);
  const auth = async (request: FastifyRequest) => {
    (request as any).authContext = identite === 'registered'
      ? { type: 'user', isAuthenticated: true, isAnonymous: false, userId: BOB, displayName: 'Bob', userLanguage: 'fr', hasFullAccess: true, canSendMessages: true }
      : undefined;
  };
  registerLinkAdmissionRoutes(app as never, prisma, auth, auth);
  await app.ready();
  try {
    const res = await app.inject({ method: 'POST', url: '/links/mshy_link/members', payload: { nickname: 'Bobby' } });
    return { res, prisma };
  } finally {
    await app.close();
  }
}

describe('#16695 — jonction par lien', () => {
  it('le lien d’un simple membre ne fait pas entrer un inscrit non-membre : 403 COMMUNITY_MEMBERS_ONLY, rien d’écrit', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR)] }, 'registered');
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('COMMUNITY_MEMBERS_ONLY');
    expect(prisma.participant.create).not.toHaveBeenCalled();
    expect(prisma.conversationShareLink.updateMany).not.toHaveBeenCalled();
  });

  it('le lien d’un simple membre ne fait pas entrer un invité sans compte', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR)] }, 'guest');
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('COMMUNITY_MEMBERS_ONLY');
    expect(prisma.participant.create).not.toHaveBeenCalled();
  });

  it('le lien d’un admin fait entrer l’inscrit dans le salon ET la communauté', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR, 'admin')] }, 'registered');
    expect(res.statusCode).toBe(201);
    expect(prisma.communityMember.createMany).toHaveBeenCalledWith({ data: [{ id: expect.any(String), communityId: COMMUNITY, userId: BOB, role: 'member' }] });
  });

  it('un membre actif de la communauté entre par le lien d’un simple membre', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR), membre(BOB)] }, 'registered');
    expect(res.statusCode).toBe(201);
    expect(prisma.communityMember.createMany).not.toHaveBeenCalled();
  });

  it('#16711 — retiré de la communauté pendant la jonction : 403 COMMUNITY_MEMBERS_ONLY, la ligne se referme, rien ne s’annonce', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR), membre(BOB)], retiresApresVerdict: [BOB] }, 'registered');
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('COMMUNITY_MEMBERS_ONLY');
    expect(ligneRefermee(prisma, 'participant-1')).toBe(true);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('#20930 — la relecture de l’appartenance est en panne pendant la jonction : 503, la ligne se referme, l’usage est rendu', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR), membre(BOB)], relectureEnPanne: [BOB] }, 'registered');
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe('COMMUNITY_MEMBERSHIP_UNVERIFIABLE');
    expect(ligneRefermee(prisma, 'participant-1')).toBe(true);
    expect(usageRendu(prisma)).toBe(true);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('#20900 — une jonction démentie rend l’usage du lien qu’elle avait pris', async () => {
    const { prisma } = await rejoindreParLien({ lignes: [membre(ACTOR), membre(BOB)], retiresApresVerdict: [BOB] }, 'registered');
    expect(usageRendu(prisma)).toBe(true);
  });

  it('#20900 — l’adhésion lève après l’écriture : la ligne se referme, l’usage est rendu, rien ne s’annonce', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR, 'admin')], admissionLeve: true }, 'registered');
    expect(res.statusCode).toBe(500);
    expect(ligneRefermee(prisma, 'participant-1')).toBe(true);
    expect(usageRendu(prisma)).toBe(true);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('#20933 — une réintégration démentie rend la ligne à son état d’avant ET l’usage du lien', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR), membre(BOB)], retiresApresVerdict: [BOB], ancienneLigne: ANCIENNE }, 'registered');
    expect(res.statusCode).toBe(403);
    expect(ligneRendueAvant(prisma, ANCIENNE)).toBe(true);
    expect(usageRendu(prisma)).toBe(true);
  });

  it('#20993 — la sortie a déjà refermé la ligne : l’état d’avant ne se repose que sur ce que CETTE jonction a écrit', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR), membre(BOB)], retiresApresVerdict: [BOB], ancienneLigne: ANCIENNE, sortieConcurrente: true }, 'registered');
    expect(res.statusCode).toBe(403);
    const ecritures = reposes(prisma, ANCIENNE);
    expect(ecritures.length).toBeGreaterThan(0);
    for (const args of ecritures) expect(args.where).toEqual(expect.objectContaining({ id: ANCIENNE.id, isActive: false, ...empreinte(shareLink.id) }));
  });

  it('#20933 — un bannissement tombé pendant la jonction refuse ET rend l’usage du lien', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR), membre(BOB)], ancienneLigne: ANCIENNE, rejointeEchoue: 'banned' }, 'registered');
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('BANNED');
    expect(usageRendu(prisma)).toBe(true);
  });

  it('#20933 — une ligne disparue pendant la jonction refuse ET rend l’usage du lien', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR), membre(BOB)], ancienneLigne: ANCIENNE, rejointeEchoue: 'vanished' }, 'registered');
    expect(res.statusCode).toBe(409);
    expect(usageRendu(prisma)).toBe(true);
  });

  it('#20933 — une création de ligne qui lève rend l’usage du lien', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR), membre(BOB)], creationLeve: true }, 'registered');
    expect(res.statusCode).toBe(500);
    expect(usageRendu(prisma)).toBe(true);
  });

  it('#20933 — une lecture du profil qui lève rend l’usage du lien', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR), membre(BOB)], profilLeve: true }, 'registered');
    expect(res.statusCode).toBe(500);
    expect(prisma.participant.create).not.toHaveBeenCalled();
    expect(usageRendu(prisma)).toBe(true);
  });

  it('#20933 — une réintégration admise ne rend aucun usage', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR), membre(BOB)], ancienneLigne: ANCIENNE }, 'registered');
    expect(res.statusCode).toBe(200);
    expect(usageRendu(prisma)).toBe(false);
    expect(prisma.participant.updateMany.mock.calls.some(([a]: any) => a.where.id === ANCIENNE.id)).toBe(false);
  });

  it('une jonction admise ne rend aucun usage', async () => {
    const { res, prisma } = await rejoindreParLien({ lignes: [membre(ACTOR, 'admin')] }, 'registered');
    expect(res.statusCode).toBe(201);
    expect(usageRendu(prisma)).toBe(false);
  });

  it('une communauté publique est inchangée', async () => {
    const { res } = await rejoindreParLien({ isPrivate: false, lignes: [] }, 'guest');
    expect(res.statusCode).toBe(201);
  });
});
