/**
 * « Est dans la conversation » ENTRE SANGS (#25217) — un Sang qui ne l'est plus
 * ne lit plus le fantôme, et un Sang apparu entre-temps reçoit l'arrivée.
 *
 * Témoins de l'audit adversarial du lot, plus ceux de ses correctifs :
 *
 * - l'instantané (ouverture ou reconnexion) revérifie le lien de Sang au moment
 *   où il NOMME un fantôme, en une lecture groupée, et une lecture qui tombe ne
 *   nomme personne ;
 * - chaque relecture des Sangs d'un fantôme éteint son point chez ceux qui l'ont
 *   reçu et ne sont plus ses Sangs ;
 * - un Sang qui quitte la conversation (`retractViewingForDepartedMember`, où
 *   convergent toutes les fins d'appartenance par `endConversationMembership`)
 *   ne reçoit plus rien ;
 * - un Sang apparu pendant qu'un autre appareil du fantôme regardait déjà
 *   reçoit l'arrivée.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { ConversationViewingHandler } from '../ConversationViewingHandler';
import { makeViewingCluster } from './viewing-cluster-fixture';
import { circleLink, messagingWorld, ADULT_BIRTH, type Row } from '../../../__tests__/helpers/messaging-circle-world';
import { relationStore } from '../../../__tests__/helpers/user-relation-store';

const CONV = 'cccccc0000000000000000e5';
const GHOST = '6400000000000000000000e1';
const SANG = '6400000000000000000000e2';

function setup(options: { readonly bondGranted?: boolean } = {}) {
  const members = [GHOST, SANG];
  const base = messagingWorld({
    users: members.map((id) => ({ id, birthDate: ADULT_BIRTH })),
    participants: members.map((userId, index) => ({
      id: `pe${String(index).padStart(22, '0')}`,
      conversationId: CONV,
      userId,
      displayName: userId,
      nickname: null,
      isActive: true,
    })),
  });
  const granted = options.bondGranted ?? true;
  const link: Row = { ...circleLink([GHOST, SANG, 'BLOOD'], 0), ...(granted ? {} : { grantedByHigh: 'CLOSE' }) };
  const relations = relationStore({ relations: [link] });
  const failure = { relations: false };
  const relationReads = jest.fn(async (args: Parameters<typeof relations.prisma.userRelation.findMany>[0]) => {
    if (failure.relations) throw new Error('liens illisibles');
    return relations.prisma.userRelation.findMany(args);
  });
  const prisma = {
    ...base.prisma,
    ...relations.prisma,
    userRelation: { ...relations.prisma.userRelation, findMany: relationReads },
  };
  const { io, emissions, open } = makeViewingCluster();
  const connectedUsers = new Map<string, unknown>();
  const socketToUser = new Map<string, string>();
  const clock = { now: 1_000_000 };
  const handler = new ConversationViewingHandler({
    io: io as never,
    prisma: prisma as never,
    privacyPreferencesService: {
      shouldShowOnlineStatus: async (userId: string) => userId !== GHOST,
      shouldShareTrace: async (userId: string) => userId !== GHOST,
    },
    connectedUsers: connectedUsers as never,
    socketToUser,
    now: () => clock.now,
  });
  const connect = (userId: string, socketId = `s-${userId}`) => {
    connectedUsers.set(userId, { id: userId, socketId, isAnonymous: false, language: 'fr' });
    socketToUser.set(socketId, userId);
    const { socket, direct } = open(userId, socketId, [CONV]);
    return { socket: socket as never, direct };
  };
  const advance = (ms: number) => {
    clock.now += ms;
  };
  const revokeBond = () => Object.assign(link, { grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' });
  const grantBond = () => Object.assign(link, { grantedByLow: 'BLOOD', grantedByHigh: 'BLOOD' });
  return { handler, emissions, connect, participants: base.participant.rows, advance, revokeBond, grantBond, failure, relationReads };
}

const snapshotOf = (direct: ReadonlyArray<{ event: string; data: unknown }>) =>
  direct.filter((d) => d.event === SERVER_EVENTS.VIEWING_SNAPSHOT).flatMap((d) => (d.data as { userIds: string[] }).userIds);

const toSang = (emissions: ReadonlyArray<{ room: string; event: string }>, event: string) =>
  emissions.filter((e) => e.room === ROOMS.user(SANG) && e.event === event);

describe('audit #25217 — un Sang qui ne l’est plus', () => {
  it('un ex-Sang (accord retiré) ne doit plus lire le fantôme dans son instantané, dix minutes après', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    world.revokeBond();
    world.advance(10 * 60_000);

    const exSang = world.connect(SANG);
    await world.handler.handleStart(exSang.socket, { conversationId: CONV });

    expect(snapshotOf(exSang.direct)).not.toContain(GHOST);
  });

  it('un Sang sorti de la conversation ne doit plus recevoir l’activité du fantôme par sa room personnelle', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    world.participants.filter((p) => p.userId === SANG).forEach((p) => Object.assign(p, { isActive: false }));
    await world.handler.retractViewingForDepartedMember(CONV, SANG);
    world.emissions.length = 0;
    world.advance(5_000);
    await world.handler.handleActivity(ghost.socket, { conversationId: CONV });
    await world.handler.handleStop(ghost.socket, { conversationId: CONV });

    expect(world.emissions.map((e) => e.room)).not.toContain(ROOMS.user(SANG));
  });
});

describe('#25217 — le lien de Sang se revérifie quand on nomme un fantôme', () => {
  it('l’instantané de RECONNEXION d’un ex-Sang ne nomme plus le fantôme', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    world.revokeBond();
    const exSang = world.connect(SANG);
    await world.handler.afterAuthentication(exSang.socket);

    expect(snapshotOf(exSang.direct)).not.toContain(GHOST);
  });

  it('FERMÉ : une lecture des liens qui tombe à l’instantané ne nomme personne', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    world.failure.relations = true;
    const sang = world.connect(SANG);
    await world.handler.handleStart(sang.socket, { conversationId: CONV });
    await world.handler.afterAuthentication(sang.socket);

    expect(snapshotOf(sang.direct)).not.toContain(GHOST);
  });

  it('un Sang toujours tenu lit encore le fantôme, à l’ouverture comme à la reconnexion', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    const sang = world.connect(SANG);
    await world.handler.handleStart(sang.socket, { conversationId: CONV });
    await world.handler.afterAuthentication(sang.socket);

    expect(snapshotOf(sang.direct)).toEqual([GHOST, GHOST]);
  });
});

describe('#25217 — une relecture des Sangs éteint le point chez qui ne l’est plus', () => {
  it('au pas de rafraîchissement, l’ex-Sang reçoit le départ AUSSITÔT, une seule fois, et plus aucune activité', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    world.revokeBond();
    world.advance(60_000);
    world.emissions.length = 0;
    await world.handler.handleActivity(ghost.socket, { conversationId: CONV });
    expect(toSang(world.emissions, SERVER_EVENTS.VIEWING_STOP)).toHaveLength(1);

    await world.handler.handleActivity(ghost.socket, { conversationId: CONV });
    await world.handler.handleStop(ghost.socket, { conversationId: CONV });

    expect(toSang(world.emissions, SERVER_EVENTS.VIEWING_STOP)).toHaveLength(1);
    expect(toSang(world.emissions, SERVER_EVENTS.VIEWING_ACTIVITY)).toHaveLength(0);
  });

  it('une relecture qui revient VIDE sur une panne éteint le point (fermé), et la suivante le rallume', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    world.failure.relations = true;
    world.advance(60_000);
    world.emissions.length = 0;
    await world.handler.handleActivity(ghost.socket, { conversationId: CONV });
    expect(toSang(world.emissions, SERVER_EVENTS.VIEWING_STOP)).toHaveLength(1);
    expect(toSang(world.emissions, SERVER_EVENTS.VIEWING_ACTIVITY)).toHaveLength(0);

    world.failure.relations = false;
    world.advance(60_000);
    await world.handler.handleActivity(ghost.socket, { conversationId: CONV });
    expect(toSang(world.emissions, SERVER_EVENTS.VIEWING_START)).toHaveLength(1);
  });

  it('un Sang devenu Sang entre deux relectures reçoit l’arrivée, puis le départ', async () => {
    const world = setup({ bondGranted: false });
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    world.grantBond();
    world.advance(60_000);
    await world.handler.handleActivity(ghost.socket, { conversationId: CONV });
    await world.handler.handleStop(ghost.socket, { conversationId: CONV });

    expect(toSang(world.emissions, SERVER_EVENTS.VIEWING_START)).toHaveLength(1);
    expect(toSang(world.emissions, SERVER_EVENTS.VIEWING_STOP)).toHaveLength(1);
  });
});

describe('#25217 — un Sang apparu pendant qu’un autre appareil regardait reçoit l’arrivée', () => {
  it('le second appareil du fantôme annonce l’arrivée au Sang que le premier n’avait pas', async () => {
    const world = setup({ bondGranted: false });
    const phone = world.connect(GHOST, 's-ghost-phone');
    await world.handler.handleStart(phone.socket, { conversationId: CONV });

    world.grantBond();
    const tablet = world.connect(GHOST, 's-ghost-tablet');
    await world.handler.handleStart(tablet.socket, { conversationId: CONV });

    expect(toSang(world.emissions, SERVER_EVENTS.VIEWING_START)).toHaveLength(1);
  });

  it('le départ du fantôme atteint ce Sang même si l’appareil qui le lui a annoncé ferme le premier', async () => {
    const world = setup({ bondGranted: false });
    const phone = world.connect(GHOST, 's-ghost-phone');
    await world.handler.handleStart(phone.socket, { conversationId: CONV });
    world.grantBond();
    const tablet = world.connect(GHOST, 's-ghost-tablet');
    await world.handler.handleStart(tablet.socket, { conversationId: CONV });

    await world.handler.handleStop(tablet.socket, { conversationId: CONV });
    expect(toSang(world.emissions, SERVER_EVENTS.VIEWING_STOP)).toHaveLength(0);
    await world.handler.handleStop(phone.socket, { conversationId: CONV });

    expect(toSang(world.emissions, SERVER_EVENTS.VIEWING_STOP)).toHaveLength(1);
  });
});
