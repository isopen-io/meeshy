/**
 * « Est dans la conversation » ENTRE SANGS (#25217) — la configuration fantôme
 * ne s'applique pas au Sang.
 *
 * Un compte qui retient sa présence dans la conversation (mode fantôme,
 * `shouldShareTrace(…, 'conversationPresence')`, #25343) n'est plus annoncé à la
 * room de la conversation, mais ses Sangs participants le voient quand même :
 * arrivée, activité, départ et instantané. Un ami ordinaire ne le voit pas, un
 * Sang dont l'accord n'est pas tenu non plus. Le lien est la loi de
 * `bloodBondedAmong` (un mineur du Sang suit les règles du Sang, #25223). Un
 * compte qui ne coupe rien ne paie aucune lecture de plus qu'avant.
 *
 * Le monde ÉVALUE chaque `where` (`messaging-circle-world.ts`) ; la grappe est
 * celle des autres harnais du regard (`viewing-cluster-fixture.ts`).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { ConversationViewingHandler } from '../ConversationViewingHandler';
import { isViewingAnyConversation } from '../../conversationViewingProbe';
import { makeViewingCluster, type Emission } from './viewing-cluster-fixture';
import { circleLink, messagingWorld, ADULT_BIRTH, MINOR_BIRTH, type CircleLink, type Row } from '../../../__tests__/helpers/messaging-circle-world';
import { relationStore } from '../../../__tests__/helpers/user-relation-store';

const CONV = 'cccccc0000000000000000e5';
const GHOST = '6400000000000000000000e1';
const SANG = '6400000000000000000000e2';
const AMI = '6400000000000000000000e3';
const SANG_SANS_ACCORD = '6400000000000000000000e4';
const SANG_MINEUR = '6400000000000000000000e5';

const LINKS: readonly CircleLink[] = [
  [GHOST, SANG, 'BLOOD'],
  [GHOST, AMI, 'FRIEND'],
  [GHOST, SANG_SANS_ACCORD, 'BLOOD'],
  [GHOST, SANG_MINEUR, 'BLOOD'],
];

const relationRows = (): Row[] =>
  LINKS.map((link, index) => {
    const row = circleLink(link, index);
    return link[1] === SANG_SANS_ACCORD ? { ...row, grantedByHigh: 'CLOSE' } : row;
  });

function setup(options: { readonly ghosts?: readonly string[] } = {}) {
  const ghosts = options.ghosts ?? [GHOST];
  const members = [GHOST, SANG, AMI, SANG_SANS_ACCORD, SANG_MINEUR];
  const base = messagingWorld({
    users: members.map((id) => ({ id, birthDate: id === SANG_MINEUR ? MINOR_BIRTH : ADULT_BIRTH })),
    participants: members.map((userId, index) => ({
      id: `pe${String(index).padStart(22, '0')}`,
      conversationId: CONV,
      userId,
      displayName: userId,
      nickname: null,
      isActive: true,
    })),
  });
  const relations = relationStore({ relations: relationRows() });
  const relationReads = jest.fn(relations.prisma.userRelation.findMany);
  const prisma = {
    ...base.prisma,
    ...relations.prisma,
    userRelation: { ...relations.prisma.userRelation, findMany: relationReads },
  };
  const { io, emissions, open } = makeViewingCluster();
  const connectedUsers = new Map<string, unknown>();
  const socketToUser = new Map<string, string>();
  const handler = new ConversationViewingHandler({
    io: io as never,
    prisma: prisma as never,
    privacyPreferencesService: {
      shouldShowOnlineStatus: async () => true,
      shouldShareTrace: async (userId: string) => !ghosts.includes(userId),
    },
    connectedUsers: connectedUsers as never,
    socketToUser,
  });
  const connect = (userId: string, socketId = `s-${userId}`) => {
    connectedUsers.set(userId, { id: userId, socketId, isAnonymous: false, language: 'fr' });
    socketToUser.set(socketId, userId);
    const { socket, direct } = open(userId, socketId, [CONV]);
    return { socket: socket as never, direct };
  };
  return { handler, emissions, connect, relationReads };
}

const of = (emissions: readonly Emission[], event: string) => emissions.filter((e) => e.event === event);
const roomsOf = (emissions: readonly Emission[], event: string) => of(emissions, event).map((e) => e.room).sort();
const sangRooms = [ROOMS.user(SANG), ROOMS.user(SANG_MINEUR)].sort();
const snapshotOf = (direct: ReadonlyArray<{ event: string; data: unknown }>) =>
  direct
    .filter((d) => d.event === SERVER_EVENTS.VIEWING_SNAPSHOT)
    .flatMap((d) => (d.data as { userIds: string[] }).userIds);

describe('#25217 — un fantôme dans la conversation n’est annoncé qu’à ses Sangs', () => {
  it('à l’ouverture : ses Sangs (mineur compris) reçoivent l’arrivée par leur room personnelle, rien ne part dans la room', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);

    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    expect(roomsOf(world.emissions, SERVER_EVENTS.VIEWING_START)).toEqual(sangRooms);
    expect(of(world.emissions, SERVER_EVENTS.VIEWING_START)).toContainEqual({
      room: ROOMS.user(SANG),
      except: [ROOMS.user(GHOST)],
      event: SERVER_EVENTS.VIEWING_START,
      data: { userId: GHOST, conversationId: CONV },
    });
  });

  it('à l’ouverture : ni l’ami ordinaire ni le Sang sans accord tenu ne sont visés', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);

    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    const rooms = world.emissions.map((e) => e.room);
    expect(rooms).not.toContain(ROOMS.user(AMI));
    expect(rooms).not.toContain(ROOMS.user(SANG_SANS_ACCORD));
    expect(rooms).not.toContain(ROOMS.conversation(CONV));
  });

  it('l’instantané d’un Sang qui ouvre APRÈS nomme le fantôme ; celui d’un ami ordinaire non', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    const sang = world.connect(SANG);
    const ami = world.connect(AMI);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    await world.handler.handleStart(sang.socket, { conversationId: CONV });
    await world.handler.handleStart(ami.socket, { conversationId: CONV });

    expect(snapshotOf(sang.direct)).toContain(GHOST);
    expect(snapshotOf(ami.direct)).not.toContain(GHOST);
  });

  it('l’instantané de reconnexion d’un Sang nomme le fantôme ; celui d’un Sang sans accord non', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });
    const sang = world.connect(SANG);
    const sansAccord = world.connect(SANG_SANS_ACCORD);

    await world.handler.afterAuthentication(sang.socket);
    await world.handler.afterAuthentication(sansAccord.socket);

    expect(snapshotOf(sang.direct)).toEqual([GHOST]);
    expect(snapshotOf(sansAccord.direct)).toEqual([]);
  });

  it('l’activité du fantôme ne part qu’à ses Sangs', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    await world.handler.handleActivity(ghost.socket, { conversationId: CONV });

    expect(roomsOf(world.emissions, SERVER_EVENTS.VIEWING_ACTIVITY)).toEqual(sangRooms);
  });

  it('le départ (fermeture d’écran, puis déconnexion) atteint les Sangs qui ont reçu l’arrivée', async () => {
    const closing = setup();
    const ghost = closing.connect(GHOST);
    await closing.handler.handleStart(ghost.socket, { conversationId: CONV });
    await closing.handler.handleStop(ghost.socket, { conversationId: CONV });
    expect(roomsOf(closing.emissions, SERVER_EVENTS.VIEWING_STOP)).toEqual(sangRooms);

    const leaving = setup();
    const again = leaving.connect(GHOST);
    await leaving.handler.handleStart(again.socket, { conversationId: CONV });
    await leaving.handler.handleSocketDisconnecting('s-' + GHOST);
    expect(roomsOf(leaving.emissions, SERVER_EVENTS.VIEWING_STOP)).toEqual(sangRooms);
  });

  it('une fin d’appartenance éteint le point chez ses Sangs', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    await world.handler.retractViewingForDepartedMember(CONV, GHOST);

    expect(roomsOf(world.emissions, SERVER_EVENTS.VIEWING_STOP)).toEqual(sangRooms);
  });

  it('la sonde de « conversation ouverte » reste muette pour un fantôme, comme avant', async () => {
    const world = setup();
    const ghost = world.connect(GHOST);
    await world.handler.handleStart(ghost.socket, { conversationId: CONV });

    await expect(isViewingAnyConversation(GHOST, [CONV])).resolves.toBe(false);
  });
});

describe('#25217 — rien ne change pour un compte qui ne coupe pas sa présence', () => {
  it('annoncé à la room de la conversation, comme avant, sans lire aucun lien de Sang', async () => {
    const world = setup({ ghosts: [] });
    const sang = world.connect(SANG);

    await world.handler.handleStart(sang.socket, { conversationId: CONV });
    await world.handler.handleActivity(sang.socket, { conversationId: CONV });
    await world.handler.handleStop(sang.socket, { conversationId: CONV });

    expect(world.emissions.map((e) => e.room)).toEqual([
      ROOMS.conversation(CONV),
      ROOMS.conversation(CONV),
      ROOMS.conversation(CONV),
    ]);
    expect(world.relationReads).not.toHaveBeenCalled();
  });
});
