/**
 * LA PORTE DE « EST DANS LA CONVERSATION » LIT LE RÉGLAGE DU MODE FANTÔME
 * (#25343, #25217).
 *
 * L'interrupteur « Mode fantôme » écrit `showConversationPresence=false`
 * (`ghostModePrivacyPatch`, `packages/shared/utils/trace-visibility.ts`), et la
 * loi de la trace `conversationPresence` en hérite `showOnlineStatus` quand la
 * clé est absente. La porte lisait le seul `showOnlineStatus` : un fantôme
 * restait annoncé à toute la conversation. Elle passe désormais par
 * `shouldShareTrace(…, 'conversationPresence')`, qui RETIENT la trace quand les
 * préférences sont illisibles.
 *
 * Aucun recul : un compte qui cache son statut en ligne reste caché même si sa
 * clé `showConversationPresence` dit `true` (union des deux restrictions).
 *
 * Le service des préférences est le VRAI, sur un monde qui évalue chaque
 * `where` : le témoin juge la lecture que la production fait.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { ConversationViewingHandler } from '../ConversationViewingHandler';
import { PrivacyPreferencesService } from '../../../services/PrivacyPreferencesService';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { makeViewingCluster, type Emission } from './viewing-cluster-fixture';
import { messagingWorld, table, ADULT_BIRTH, type CircleLink, type Row } from '../../../__tests__/helpers/messaging-circle-world';

const CONV = 'cccccc0000000000000000f5';
const SUBJECT = '6400000000000000000000f1';
const SANG = '6400000000000000000000f2';
const AMI = '6400000000000000000000f3';

const LINKS: readonly CircleLink[] = [
  [SUBJECT, SANG, 'BLOOD'],
  [SUBJECT, AMI, 'FRIEND'],
];

function setup(options: { readonly privacy?: Row; readonly preferencesUnreadable?: boolean } = {}) {
  const members = [SUBJECT, SANG, AMI];
  const base = messagingWorld({
    links: LINKS,
    users: members.map((id) => ({ id, birthDate: ADULT_BIRTH })),
    participants: members.map((userId, index) => ({
      id: `pf${String(index).padStart(22, '0')}`,
      conversationId: CONV,
      userId,
      displayName: userId,
      nickname: null,
      isActive: true,
    })),
  });
  const documents = table(options.privacy ? [{ userId: SUBJECT, privacy: options.privacy }] : []);
  const userPreferences = {
    ...documents,
    findMany: (args: Parameters<typeof documents.findMany>[0]) =>
      options.preferencesUnreadable ? Promise.reject(new Error('préférences illisibles')) : documents.findMany(args),
  };
  const prisma = { ...base.prisma, userPreferences, userPreference: table([]) };
  const { io, emissions, open } = makeViewingCluster();
  const connectedUsers = new Map<string, unknown>();
  const socketToUser = new Map<string, string>();
  const handler = new ConversationViewingHandler({
    io: io as never,
    prisma: prisma as never,
    privacyPreferencesService: new PrivacyPreferencesService(prisma as never),
    connectedUsers: connectedUsers as never,
    socketToUser,
  });
  const connect = (userId: string) => {
    const socketId = `s-${userId}`;
    connectedUsers.set(userId, { id: userId, socketId, isAnonymous: false, language: 'fr' });
    socketToUser.set(socketId, userId);
    return open(userId, socketId, [CONV]).socket as never;
  };
  return { handler, emissions, connect };
}

const startRooms = (emissions: readonly Emission[]) =>
  emissions.filter((e) => e.event === SERVER_EVENTS.VIEWING_START).map((e) => e.room);

describe('#25343 — la porte du regard lit le réglage « présence dans la conversation »', () => {
  beforeEach(() => clearPrivacyPreferencesCache());

  it('un fantôme (`showConversationPresence=false`) est caché à la conversation et à l’ami, vu de son Sang', async () => {
    const world = setup({ privacy: { showConversationPresence: false } });

    await world.handler.handleStart(world.connect(SUBJECT), { conversationId: CONV });

    expect(startRooms(world.emissions)).toEqual([ROOMS.user(SANG)]);
  });

  it('FERMÉ : des préférences illisibles cachent le compte à la conversation', async () => {
    const world = setup({ preferencesUnreadable: true });

    await world.handler.handleStart(world.connect(SUBJECT), { conversationId: CONV });

    expect(startRooms(world.emissions)).not.toContain(ROOMS.conversation(CONV));
  });

  it('aucun recul : un statut en ligne caché reste caché même si la présence en conversation dit oui', async () => {
    const world = setup({ privacy: { showOnlineStatus: false, showConversationPresence: true } });

    await world.handler.handleStart(world.connect(SUBJECT), { conversationId: CONV });

    expect(startRooms(world.emissions)).not.toContain(ROOMS.conversation(CONV));
  });

  it('un compte ordinaire est annoncé à la conversation, comme avant', async () => {
    const world = setup();

    await world.handler.handleStart(world.connect(SUBJECT), { conversationId: CONV });

    expect(startRooms(world.emissions)).toEqual([ROOMS.conversation(CONV)]);
  });
});
