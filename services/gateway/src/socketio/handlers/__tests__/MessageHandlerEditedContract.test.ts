/**
 * @jest-environment node
 *
 * `message:edited` a TROIS producteurs, et un seul décodeur par client.
 *
 * - `MessageHandler.handleMessageEdit` — le transport socket, celui QU'EMPLOIE
 *   LE WEB (`messaging.service.ts` émet `message:edit`) et que son propre
 *   commentaire nomme « le transport d'édition PRIMAIRE » ;
 * - `MeeshySocketIOManager.broadcastMessageEdited` — le chemin des résumés
 *   d'appel ;
 * - `broadcastMessageMutation` — le chemin REST, celui qu'emploie iOS pour
 *   ÉDITER (`PUT /messages/:messageId`).
 *
 * Les trois construisent leur charge utile à la main, chacun dans son fichier.
 * C'est la « quatrième famille » (cf. `services/gateway/CLAUDE.md`) : une
 * déclaration PRÉSENTE, bien formée, et fausse contre son producteur. Le
 * contrat partagé déclare `message:edited` comme un `SocketIOMessage`
 * (`socketio-events.ts`), dont SEPT champs sont requis — et le producteur
 * socket n'en servait que quatre.
 *
 * **Ce n'est pas un piège armé, c'est une panne.** Le décodeur iOS
 * (`APIMessage.init(from:)`, MessageModels.swift) lit `senderId` et `createdAt`
 * en `try c.decode(...)` — NON tolérant, contrairement à ses voisins en
 * `decodeIfPresent`. Une clé absente y fait échouer le décodage du message
 * ENTIER ; `MessageSocketManager.decode` journalise « decode DROP » et
 * abandonne, si bien que `messageEdited` ne publie jamais rien.
 *
 *     un utilisateur web édite un message
 *       → la passerelle diffuse la charge partielle à TOUT le salon
 *       → chaque client iOS présent la rejette au décodage
 *       → l'édition n'apparaît JAMAIS en direct sur iOS.
 *
 * web → web marchait (son écouteur est typé `any` et applique un patch),
 * Android marchait (`ApiMessage.senderId`/`createdAt` sont `String? = null`) —
 * seul iOS, le client le plus strict, tombait, et en silence.
 *
 * Les affirmations sont SÉPARÉES parce que la séparation EST le diagnostic :
 * la première qui tombe nomme le champ perdu, là où un unique `toEqual`
 * laisserait chercher partout.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Server as SocketIOServer, Socket } from 'socket.io';

// ── Module-level mocks ─────────────────────────────────────────────────────

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({
      info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(),
    })),
    warn: jest.fn(),
  },
  performanceLogger: {
    withTiming: jest.fn().mockImplementation((_n: unknown, fn: () => unknown) => fn()),
  },
}));

const mockNormalizeConversationId = jest.fn() as jest.Mock<any>;
const mockGetConnectedUser = jest.fn() as jest.Mock<any>;
jest.mock('../../utils/socket-helpers', () => ({
  getConnectedUser: (...a: any[]) => mockGetConnectedUser(...a),
  extractJWTToken: jest.fn(),
  extractSessionToken: jest.fn(),
  normalizeConversationId: (...a: any[]) => mockNormalizeConversationId(...a),
}));

const mockValidateSocketEvent = jest.fn() as jest.Mock<any>;
jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: (...a: any[]) => mockValidateSocketEvent(...a),
}));

const mockValidateMessageLength = jest.fn() as jest.Mock<any>;
jest.mock('../../../config/message-limits', () => ({ ...(jest.requireActual('../../../config/message-limits') as object),
  validateMessageLength: (...a: any[]) => mockValidateMessageLength(...a),
  MESSAGE_LIMITS: { MAX_MESSAGE_LENGTH: 5000 },
}));

const mockCheckLimit = jest.fn() as jest.Mock<any>;
const mockGetRateLimitInfo = jest.fn() as jest.Mock<any>;
jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../../__tests__/helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: (...a: any[]) => mockCheckLimit(...a), resetIn: (...a: any[]) => mockGetRateLimitInfo(...a) },
  });
});

const mockIsBlockedBetween = jest.fn() as jest.Mock<any>;
jest.mock('../../../utils/blocking', () => ({
  isBlockedBetween: (...a: any[]) => mockIsBlockedBetween(...a),
}));

const mockResolveParticipant = jest.fn() as jest.Mock<any>;
jest.mock('../../utils/participant-resolver', () => ({
  resolveParticipant: (...a: any[]) => mockResolveParticipant(...a),
}));

const mockGroupSocketsByLanguage = jest.fn() as jest.Mock<any>;
const mockFilterMessagePayloadForLanguages = jest.fn() as jest.Mock<any>;
jest.mock('../../utils/message-payload-filter', () => ({
  groupSocketsByLanguage: (...a: any[]) => mockGroupSocketsByLanguage(...a),
  filterMessagePayloadForLanguages: (...a: any[]) => mockFilterMessagePayloadForLanguages(...a),
}));

const mockGetCacheStore = jest.fn() as jest.Mock<any>;
const mockCacheGet = jest.fn() as jest.Mock<any>;
const mockCacheSet = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: () => mockGetCacheStore(),
}));

const mockResolveMentionedUsers = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/MentionService', () => ({
  resolveMentionedUsers: (...a: any[]) => mockResolveMentionedUsers(...a), withoutPendingMessageRequests: async (_p: unknown, _c: unknown, ids: readonly string[]) => [...ids],
}));

jest.mock('../../../services/messaging/postReplySnapshot', () => ({
  buildPostReplyTo: jest.fn(),
  postReplyToFromMetadata: jest.fn(() => null),
  POST_REPLY_SNAPSHOT_SELECT: { id: true },
}));

jest.mock('../../serializeAttachmentForSocket', () => ({
  serializeAttachmentForSocket: jest.fn((a: unknown) => a),
}));

jest.mock('../../../services/ConversationStatsService', () => ({
  conversationStatsService: { updateOnNewMessage: jest.fn(() => Promise.resolve()) },
}));

jest.mock('../../../services/ConversationMessageStatsService', () => ({
  ...(jest.requireActual('../../../services/ConversationMessageStatsService') as object),
  conversationMessageStatsService: {
    onNewMessage: jest.fn(() => Promise.resolve()),
    onMessageDeleted: jest.fn(() => Promise.resolve()),
    onMessageEdited: jest.fn(() => Promise.resolve()),
  },
}));

// ── After all mocks, import the class ──────────────────────────────────────

import { MessageHandler, type MessageHandlerDependencies } from '../MessageHandler';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';

// ── Constants ──────────────────────────────────────────────────────────────

const VALID_MSG_ID = 'a1b2c3d4e5f6a1b2c3d4e5f6';
const VALID_CONV_ID = 'c1d2e3f4a5b6c1d2e3f4a5b6';
const USER_ID = 'user0011223344556677889900';
const PARTICIPANT_ID = 'part0011223344556677889900';
/**
 * DANS la fenêtre d'édition de 24 h (`admitMessageEdit`). Une date figée dans
 * le passé y ferait tomber le témoin sur un refus d'admission — c'est-à-dire
 * pour la mauvaise raison, sans jamais atteindre le producteur qu'il garde.
 */
const CREATED_AT = new Date(Date.now() - 60_000);

// ── Helpers ────────────────────────────────────────────────────────────────

function makeSocket(overrides: Partial<Socket> = {}): jest.Mocked<Socket> {
  return {
    id: 'socket-1',
    emit: jest.fn(),
    broadcast: { to: jest.fn(() => ({ emit: jest.fn() })) },
    ...overrides,
  } as unknown as jest.Mocked<Socket>;
}

function makeIO(): jest.Mocked<SocketIOServer> {
  const emitsByRoom = new Map<string, any[][]>();
  const sent: Array<{ rooms: readonly string[]; excepts: readonly string[]; args: any[] }> = [];
  // `except` RETIENT, il n'avale plus. Un double qui le laissait tomber
  // enregistrait une diffusion de room comme si elle atteignait TOUT LE MONDE,
  // y compris les lecteurs qu'elle venait d'exclure : aucun témoin d'exclusion
  // ne pouvait s'y écrire — un double mente aussi par ce qu'il ACCEPTE.
  const chain = (rooms: readonly string[], excepts: readonly string[]): any => ({
    // `to()` accepte une CHAÎNE ou un TABLEAU, et depuis #20824 la branche de
    // room en reçoit un tableau (room de conversation + rooms personnelles des
    // lecteurs vivants). On APLATIT, comme `except` juste en dessous : sans
    // cela le tableau entrait comme UN élément, `rooms.includes(…)` rendait
    // faux, et `reaching` ne voyait plus aucune émission — un double mente
    // aussi par la FORME qu'il accepte.
    to: jest.fn((room: string | string[]) => chain([...rooms, ...(Array.isArray(room) ? room : [room])], excepts)),
    except: jest.fn((room: string | string[]) =>
      chain(rooms, [...excepts, ...(Array.isArray(room) ? room : [room])]),
    ),
    emit: jest.fn((...args: any[]) => {
      sent.push({ rooms, excepts, args });
      for (const room of rooms) emitsByRoom.set(room, [...(emitsByRoom.get(room) ?? []), args]);
      return true;
    }),
  });
  return {
    to: jest.fn((room: string | string[]) => chain(Array.isArray(room) ? [...room] : [room], [])),
    sockets: { adapter: { rooms: new Map() } },
    __emitsByRoom: emitsByRoom,
    __sent: sent,
  } as unknown as jest.Mocked<SocketIOServer>;
}

/** Les émissions d'un événement qui ATTEIGNENT réellement une room donnée. */
function reaching(io: SocketIOServer, event: string, room: string): any[] {
  const sent = (io as unknown as { __sent: Array<{ rooms: readonly string[]; excepts: readonly string[]; args: any[] }> }).__sent;
  return sent.filter(
    (s) =>
      s.args[0] === event &&
      (s.rooms.includes(room) || s.rooms.includes(ROOMS.conversation(VALID_CONV_ID))) &&
      !s.excepts.includes(room),
  );
}

function emitsTo(io: SocketIOServer, room: string): any[][] {
  return ((io as unknown as { __emitsByRoom: Map<string, any[][]> }).__emitsByRoom.get(room)) ?? [];
}

function makePrisma(): jest.Mocked<PrismaClient> {
  return {
    conversation: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    userMessageDeletion: { findMany: async () => [] },
    participant: { findMany: jest.fn(), findFirst: jest.fn(async () => ({ id: PARTICIPANT_ID, user: { role: 'USER' } })) },
    message: { findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    user: { findUnique: jest.fn(), findMany: jest.fn() },
    mention: { findMany: jest.fn(), deleteMany: jest.fn() },
    post: { findUnique: jest.fn() },
  } as unknown as jest.Mocked<PrismaClient>;
}

function makeDeps(): MessageHandlerDependencies {
  return {
    io: makeIO(),
    prisma: makePrisma(),
    messagingService: { handleMessage: jest.fn() } as any,
    translationService: { retranslateMessageAsync: jest.fn(() => Promise.resolve()) } as any,
    statusService: { updateLastSeen: jest.fn() } as any,
    notificationService: { createMessageNotification: jest.fn() } as any,
    connectedUsers: new Map<string, any>(),
    socketToUser: new Map<string, string>(),
    stats: { messages_processed: 0, errors: 0 },
    agentClient: null,
    attachmentService: {
      getAttachment: jest.fn(),
      deleteAttachment: jest.fn(() => Promise.resolve()),
    } as any,
    readStatusService: {
      measureUnreadCountsForParticipants: jest.fn(),
      markMessagesAsReceived: jest.fn(),
      getLatestMessageSummary: jest.fn(),
    } as any,
    privacyPreferencesService: {
      readersWithholdingTrace: async () => new Set<string>(), shouldShowReadReceipts: jest.fn(),
      getPreferencesForUsers: jest.fn(),
    } as any,
  } as MessageHandlerDependencies;
}

/**
 * La ligne que le `select` de `handleMessageEdit` rapporte réellement — pas une
 * ligne inventée. Tout ce que le producteur peut servir doit sortir d'ici : si
 * un champ requis n'y est pas, c'est le `select` qu'il faut élargir, et le
 * témoin doit le dire en tombant.
 */
function makeMessageRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: VALID_MSG_ID,
    conversationId: VALID_CONV_ID,
    senderId: PARTICIPANT_ID,
    content: 'Original content',
    originalLanguage: 'fr',
    messageType: 'text',
    createdAt: CREATED_AT,
    expiresAt: null,
    metadata: null,
    sender: { id: PARTICIPANT_ID, userId: USER_ID, displayName: 'Alice', avatar: null, role: 'member' },
    attachments: [],
    conversation: { isActive: true, closedAt: null, createdAt: CREATED_AT, lastMessageAt: CREATED_AT, participants: [] },
    ...overrides,
  };
}

// ── Suite ──────────────────────────────────────────────────────────────────

describe('message:edited — le transport socket sert le contrat que le décodeur iOS EXIGE', () => {
  let handler: MessageHandler;
  let deps: ReturnType<typeof makeDeps>;
  let socket: jest.Mocked<Socket>;
  let callback: jest.Mock<any>;

  /** La charge utile `message:edited` réellement passée à `emit`. */
  function emittedEdited(): Record<string, unknown> | undefined {
    const call = emitsTo(deps.io, ROOMS.conversation(VALID_CONV_ID))
      .find((c) => c[0] === SERVER_EVENTS.MESSAGE_EDITED);
    return call?.[1] as Record<string, unknown> | undefined;
  }

  async function editOverSocket(): Promise<Record<string, unknown>> {
    await handler.handleMessageEdit(
      socket,
      { messageId: VALID_MSG_ID, content: 'Edited content' },
      callback
    );
    const payload = emittedEdited();
    // Nommer le refus quand il y en a un : sans cela le témoin tombe sur
    // « payload undefined » et laisse chercher partout, alors que le
    // gestionnaire a déjà dit pourquoi il n'a rien émis.
    expect(callback).not.toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    expect(payload).toBeDefined();
    return payload as Record<string, unknown>;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockCheckLimit.mockResolvedValue(true);
    mockGetRateLimitInfo.mockReturnValue({ resetIn: 30000 });
    mockValidateSocketEvent.mockReturnValue({
      success: true,
      data: { messageId: VALID_MSG_ID, content: 'Edited content' },
    });
    mockGetCacheStore.mockReturnValue({ get: mockCacheGet, set: mockCacheSet });
    mockCacheGet.mockResolvedValue(null);
    mockCacheSet.mockResolvedValue(undefined);
    mockNormalizeConversationId.mockResolvedValue(VALID_CONV_ID);
    mockResolveMentionedUsers.mockResolvedValue([]);

    deps = makeDeps();
    handler = new MessageHandler(deps);
    socket = makeSocket();
    callback = jest.fn();

    deps.socketToUser.set('socket-1', USER_ID);
    deps.connectedUsers.set(USER_ID, {
      id: USER_ID, socketId: 'socket-1', isAnonymous: false,
      language: 'fr', resolvedLanguages: ['fr'], userId: USER_ID, participantId: PARTICIPANT_ID,
    });
    mockGetConnectedUser.mockImplementation((id: string, map: Map<string, any>) => {
      const u = map.get(id);
      return u ? { user: u, realUserId: u.id } : null;
    });

    (deps.prisma.message.findFirst as jest.Mock<any>).mockResolvedValue(makeMessageRecord());
    (deps.prisma.message.updateMany as jest.Mock<any>).mockResolvedValue({ count: 1 });
    (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
    (deps.prisma.mention.findMany as jest.Mock<any>).mockResolvedValue([]);
  });

  it("sert `senderId` — sans lui le décodage iOS du message ENTIER échoue", async () => {
    const payload = await editOverSocket();

    // `APIMessage.senderId` est un `String` NON optionnel, décodé en
    // `try c.decode`. Son absence ne dégrade pas la bulle : elle fait tomber
    // tout le message, en silence, dans un `decode DROP`.
    expect(payload.senderId).toBeDefined();
  });

  it("sert `createdAt` — même exigence, même issue silencieuse", async () => {
    const payload = await editOverSocket();

    expect(payload.createdAt).toBeDefined();
  });

  it('sert `messageType` — requis par `SocketIOMessage`', async () => {
    const payload = await editOverSocket();

    expect(payload.messageType).toBe('text');
  });

  it("sert le `senderId` du fil comme un `User.id`, pas un `Participant.id`", async () => {
    const payload = await editOverSocket();

    // Le contrat de fil est celui de `buildMessageNewPayload` : les clients
    // comparent le `senderId` reçu à leur propre `User.id` pour reconnaître
    // leurs messages. Servir le `Participant.id` sur l'édition et le `User.id`
    // sur l'envoi ferait de la même bulle « la mienne » puis « celle d'un
    // autre » selon l'événement qui l'a touchée en dernier.
    expect(payload.senderId).toBe(USER_ID);
  });

  it('ne perd RIEN de ce que le producteur servait déjà', async () => {
    const payload = await editOverSocket();

    // Le lot est ADDITIF : un décodeur qui lisait déjà l'un de ces champs
    // continue de le lire. Ce témoin est ce qui rend la mesure vérifiable.
    expect(payload.id).toBe(VALID_MSG_ID);
    expect(payload.conversationId).toBe(VALID_CONV_ID);
    expect(payload.content).toBe('Edited content');
    expect(payload.originalLanguage).toBe('fr');
    expect(payload.isEdited).toBe(true);
    expect(payload.editedAt).toBeInstanceOf(Date);
    expect(payload.translations).toEqual([]);
    expect(payload.attachments).toEqual([]);
    expect(payload.sender).toEqual(
      expect.objectContaining({ id: PARTICIPANT_ID, userId: USER_ID, displayName: 'Alice' })
    );
  });
});

/**
 * Le PLANCHER D'HISTORIQUE sur ce transport — le second de l'édition.
 *
 * Un audit adversarial l'a prouvé ROUGE : la garde du cycle 147 avait été
 * posée sur `broadcastMessageMutation` (le chemin REST) et pas ici, alors que
 * deux doc-comments du dépôt nomment celui-ci « le transport d'édition
 * PRIMAIRE ». `CLIENT_EVENTS.MESSAGE_EDIT` est enregistré, validé Zod et
 * rate-limité : toute socket authentifiée l'atteint. Et #9223 exige qu'un
 * ancien client continue de fonctionner — c'est précisément l'ancien web qui
 * l'émettait.
 *
 * Les témoins vivent dans CE fichier, et non dans un nouveau : son harnais
 * porte déjà les seize doubles de module du gestionnaire, et en recopier une
 * partie est le « double partiel » que le dépôt documente trois fois (il ne se
 * signale qu'au moment où le module grandit).
 *
 * Le double de participants ÉVALUE le `where` : la requête des lecteurs
 * TARDIFS doit pouvoir ne rien rendre, sans quoi chaque participant est tenu
 * pour suspect et l'audience se restreint dans tous les témoins du fichier.
 */
describe('message:edited — le transport socket respecte le PLANCHER D\'HISTORIQUE', () => {
  let handler: MessageHandler;
  let deps: ReturnType<typeof makeDeps>;
  let socket: jest.Mocked<Socket>;
  let callback: jest.Mock<any>;

  const HOTE: MongoDocument = {
    id: PARTICIPANT_ID, userId: USER_ID, conversationId: VALID_CONV_ID, isActive: true,
    role: 'creator', joinedAt: new Date(CREATED_AT.getTime() - 86_400_000),
    shareLinkId: null, historyVisibleFrom: null, permissions: {},
    anonymousSession: null, user: { role: 'USER' },
  };

  /** Entré APRÈS le message, et son lien REFUSE l'historique. */
  const invite = (overrides: MongoDocument = {}): MongoDocument => ({
    id: 'p-invite', userId: null, conversationId: VALID_CONV_ID, isActive: true,
    role: 'member', joinedAt: new Date(CREATED_AT.getTime() + 60_000),
    shareLinkId: 'lnk-ferme', historyVisibleFrom: null, permissions: {},
    anonymousSession: { rights: null }, user: null, ...overrides,
  });

  const ROOM_INVITE = ROOMS.user('p-invite');

  function armer(participants: MongoDocument[]): void {
    (deps.prisma.participant.findMany as jest.Mock<any>).mockImplementation(async (args: any) =>
      participants.filter((row) => matchesMongoWhere(row, args?.where ?? {})),
    );
    (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue({ createdAt: CREATED_AT });
    (deps.prisma as unknown as Record<string, unknown>).conversationShareLink = {
      findMany: jest.fn(async () => [
        { id: 'lnk-ferme', allowViewHistory: false },
        { id: 'lnk-ouvert', allowViewHistory: true },
      ]),
    };
  }

  const editer = () =>
    handler.handleMessageEdit(socket, { messageId: VALID_MSG_ID, content: 'SECRET APRÈS ÉDITION' }, callback);

  beforeEach(() => {
    jest.clearAllMocks();
    mockCheckLimit.mockResolvedValue(true);
    mockGetRateLimitInfo.mockReturnValue({ resetIn: 30000 });
    mockValidateSocketEvent.mockReturnValue({
      success: true,
      data: { messageId: VALID_MSG_ID, content: 'SECRET APRÈS ÉDITION' },
    });
    mockGetCacheStore.mockReturnValue({ get: mockCacheGet, set: mockCacheSet });
    mockCacheGet.mockResolvedValue(null);
    mockCacheSet.mockResolvedValue(undefined);
    mockNormalizeConversationId.mockResolvedValue(VALID_CONV_ID);
    mockResolveMentionedUsers.mockResolvedValue([]);

    deps = makeDeps();
    handler = new MessageHandler(deps);
    socket = makeSocket();
    callback = jest.fn();

    deps.socketToUser.set('socket-1', USER_ID);
    deps.connectedUsers.set(USER_ID, {
      id: USER_ID, socketId: 'socket-1', isAnonymous: false,
      language: 'fr', resolvedLanguages: ['fr'], userId: USER_ID, participantId: PARTICIPANT_ID,
    });
    mockGetConnectedUser.mockImplementation((id: string, map: Map<string, any>) => {
      const u = map.get(id);
      return u ? { user: u, realUserId: u.id } : null;
    });

    (deps.prisma.message.findFirst as jest.Mock<any>).mockResolvedValue(makeMessageRecord());
    (deps.prisma.message.updateMany as jest.Mock<any>).mockResolvedValue({ count: 1 });
    (deps.prisma.mention.findMany as jest.Mock<any>).mockResolvedValue([]);
  });

  it('un invité SANS historique, entré après le message, ne reçoit pas le texte édité', async () => {
    armer([HOTE, invite()]);

    await editer();

    // Ni par sa room personnelle, ni par une diffusion de room qui l'inclut.
    expect(reaching(deps.io, SERVER_EVENTS.MESSAGE_EDITED, ROOM_INVITE)).toEqual([]);
  });

  it("l'hôte reçoit bien son édition — la porte échoue en montrant moins, pas rien", async () => {
    armer([HOTE, invite()]);

    await editer();

    const versHote = reaching(deps.io, SERVER_EVENTS.MESSAGE_EDITED, ROOMS.user(USER_ID));
    expect(versHote.length).toBeGreaterThan(0);
    expect(JSON.stringify(versHote)).toContain('SECRET APRÈS ÉDITION');
  });

  it('cas nominal — personne n’est arrivé après le message : la room entière', async () => {
    armer([HOTE, invite({ joinedAt: new Date(CREATED_AT.getTime() - 3_600_000) })]);

    await editer();

    const versRoom = emitsTo(deps.io, ROOMS.conversation(VALID_CONV_ID)).filter(
      (c) => c[0] === SERVER_EVENTS.MESSAGE_EDITED,
    );
    expect(versRoom.length).toBe(1);
  });

  describe('#26094 — le message cité est échu ou masqué pour un lecteur', () => {
    const QUOTED_ID = 'b1b2c3d4e5f6a1b2c3d4e5f6';
    const DIED_AT = new Date(CREATED_AT.getTime() + 5_000);
    const PEER: MongoDocument = invite({ id: 'p-peer', userId: 'peer-user', shareLinkId: null, joinedAt: new Date(CREATED_AT.getTime() - 3_600_000) });
    const editedFor = (key: string) =>
      reaching(deps.io, SERVER_EVENTS.MESSAGE_EDITED, ROOMS.user(key)).map(({ args }) => args[1] as Record<string, unknown>);

    const citer = (reader: { readonly dead?: string; readonly masked?: string }) => {
      armer([HOTE, PEER]);
      (deps.prisma.message.findFirst as jest.Mock<any>).mockResolvedValue(makeMessageRecord({ replyToId: QUOTED_ID }));
      const tables = deps.prisma as unknown as Record<string, Record<string, unknown>>;
      tables.message.findMany = jest.fn(async (args: any) => args?.where?.id?.in?.includes(QUOTED_ID)
        ? [{ id: QUOTED_ID, replyToId: null, senderId: 'p-other', ephemeralDuration: 60, effectFlags: 0, expiresAt: null }]
        : []);
      tables.messageStatusEntry = {
        findMany: jest.fn(async () => reader.dead
          ? [{ messageId: QUOTED_ID, participantId: 'p-dead', ephemeralExpiresAt: DIED_AT, participant: { userId: reader.dead } }]
          : []),
      };
      tables.userMessageDeletion.findMany = jest.fn(async (args: any) =>
        reader.masked && args?.where?.messageId === QUOTED_ID ? [{ userId: reader.masked, messageId: QUOTED_ID }] : []);
      const enqueue = jest.fn(async (_params: any) => undefined);
      (handler as unknown as Record<string, unknown>)._enqueueOfflineEventForParticipants = enqueue;
      return enqueue;
    };

    it.each([['un pair', 'peer-user', USER_ID], ['l’éditeur', USER_ID, 'peer-user']] as const)('échu pour %s : la réponse modifiée lui part vide et datée, en direct comme dans la file, et entière aux autres', async (_who, dead, other) => {
      const enqueue = citer({ dead });

      await editer();

      const [served, ...more] = editedFor(dead);
      expect(more).toEqual([]);
      expect(served).toMatchObject({ id: VALID_MSG_ID, replyToId: QUOTED_ID, content: '', expiresAt: DIED_AT });
      expect(JSON.stringify(editedFor(other))).toContain('SECRET APRÈS ÉDITION');
      const queued = enqueue.mock.calls[0]![0];
      expect(queued.resolvePayloadForReader(dead, 'p-dead')).toMatchObject({ content: '', expiresAt: DIED_AT });
      expect(queued.resolvePayloadForReader(other, 'p-other-reader')).toMatchObject({ content: 'SECRET APRÈS ÉDITION' });
    });

    it('#26098 — la citation voyage avec l’édition, vidée pour qui le cité est échu, en direct comme dans la file', async () => {
      const enqueue = citer({ dead: 'peer-user' });
      (deps.prisma.message.findUnique as jest.Mock<any>).mockImplementation(async (args: any) => args?.where?.id === QUOTED_ID
        ? { id: QUOTED_ID, conversationId: VALID_CONV_ID, senderId: 'p-other', content: 'le texte cité', createdAt: CREATED_AT, sender: { id: 'p-other', displayName: 'Bob' }, attachments: [] }
        : { createdAt: CREATED_AT });

      await editer();

      const expected = { replyToId: QUOTED_ID, replyTo: { id: QUOTED_ID, content: 'le texte cité', sender: { displayName: 'Bob' } } };
      expect(editedFor(USER_ID)[0]).toMatchObject(expected);
      const { resolvePayloadForReader } = enqueue.mock.calls[0]![0];
      expect(resolvePayloadForReader(USER_ID, PARTICIPANT_ID)).toMatchObject(expected);
      for (const served of [editedFor('peer-user')[0], resolvePayloadForReader('peer-user', 'p-peer')]) {
        expect(served).toMatchObject({ content: '', replyTo: { id: QUOTED_ID, content: '', deletedAt: DIED_AT } });
        expect(JSON.stringify(served)).not.toContain('le texte cité');
      }
    });

    it('#26098 — une pièce citée scellée au repos part signée pour chacun, et la file scelle sa charge', async () => {
      process.env.ATTACHMENT_URL_SIGNING_KEY = Buffer.alloc(32, 9).toString('base64');
      try {
        const enqueue = citer({});
        const file = '2026/11/6987351d1bfc89fdaac7aa3a/49a295770bef21e4920ffe72eb50da35.webp';
        (deps.prisma.message.findUnique as jest.Mock<any>).mockImplementation(async (args: any) => args?.where?.id === QUOTED_ID
          ? { id: QUOTED_ID, conversationId: VALID_CONV_ID, senderId: 'p-other', content: 'ouvert', encryptionMode: 'server', isEncrypted: false, createdAt: CREATED_AT, attachments: [{ id: 'a1b2c3d4e5f6a1b2c3d4e5aa', mimeType: 'image/webp', fileUrl: file, thumbnailUrl: null }] }
          : { createdAt: CREATED_AT });

        await editer();

        const { resolvePayloadForReader, atRest } = enqueue.mock.calls[0]![0];
        const live = [USER_ID, 'peer-user'].map((key) => editedFor(key));
        expect(live.map((sent) => sent.length)).toEqual([1, 1]);
        const urls = [...live.map(([served]) => served), resolvePayloadForReader('peer-user', 'p-peer')].map((served: any) => served.replyTo.attachments[0].fileUrl);
        for (const url of urls) expect(url).toMatch(/^\/api\/v1\/attachments\/signed\//);
        expect(urls[0]).not.toBe(urls[1]);
        expect(atRest).toBe(true);
      } finally {
        delete process.env.ATTACHMENT_URL_SIGNING_KEY;
      }
    });

    it('masqué à un pair : l’édition lui part sans l’identifiant de la ligne masquée', async () => {
      const enqueue = citer({ masked: 'peer-user' });

      await editer();

      const [served, ...more] = editedFor('peer-user');
      expect(more).toEqual([]);
      expect(served).toMatchObject({ content: 'SECRET APRÈS ÉDITION' });
      expect(JSON.stringify(served)).not.toContain(QUOTED_ID);
      expect(JSON.stringify(enqueue.mock.calls[0]![0].resolvePayloadForReader('peer-user', 'p-peer'))).not.toContain(QUOTED_ID);
      expect(JSON.stringify(editedFor(USER_ID))).toContain(QUOTED_ID);
    });
  });

  it('#26215 — arrivé entre le message cité et la réponse : l’édition lui part sans la citation, en direct comme dans la file', async () => {
    const quotedId = 'b1b2c3d4e5f6a1b2c3d4e5f6';
    const quoted = {
      id: quotedId, conversationId: VALID_CONV_ID, senderId: 'p-other', replyToId: null, content: 'le texte cité', effectFlags: 0,
      createdAt: new Date(CREATED_AT.getTime() - 3_600_000), sender: { id: 'p-other', displayName: 'Bob' }, attachments: [],
    };
    armer([HOTE, invite({ id: 'p-late', userId: 'late-user', joinedAt: new Date(CREATED_AT.getTime() - 60_000), permissions: { canViewHistory: false } })]);
    const { message } = deps.prisma as unknown as Record<string, Record<string, unknown>>;
    message.findFirst = jest.fn(async () => makeMessageRecord({ replyToId: quotedId }));
    message.findMany = jest.fn(async (args: any) => (args?.where?.id?.in?.includes(quotedId) ? [quoted] : []));
    message.findUnique = jest.fn(async (args: any) => (args?.where?.id === quotedId ? quoted : { createdAt: CREATED_AT }));
    const enqueue = jest.fn(async (_params: any) => undefined);
    (handler as unknown as Record<string, unknown>)._enqueueOfflineEventForParticipants = enqueue;

    await editer();

    const live = reaching(deps.io, SERVER_EVENTS.MESSAGE_EDITED, ROOMS.user('late-user'));
    expect(live).toHaveLength(1);
    for (const served of [live, enqueue.mock.calls[0]![0].resolvePayloadForReader('late-user', 'p-late')]) {
      expect(JSON.stringify(served)).toContain('SECRET APRÈS ÉDITION');
      expect(JSON.stringify(served)).not.toMatch(new RegExp(`${quotedId}|le texte cité`));
    }
    expect(JSON.stringify(reaching(deps.io, SERVER_EVENTS.MESSAGE_EDITED, ROOMS.user(USER_ID)))).toContain('le texte cité');
  });

  it('un invité entré après le message mais par un lien OUVERT reçoit son édition', async () => {
    armer([HOTE, invite({ shareLinkId: 'lnk-ouvert' })]);

    await editer();

    const versRoom = emitsTo(deps.io, ROOMS.conversation(VALID_CONV_ID)).filter(
      (c) => c[0] === SERVER_EVENTS.MESSAGE_EDITED,
    );
    expect(versRoom.length).toBe(1);
  });
});

/**
 * #17026 — CINQUIÈME site de la famille, que l'issue n'énumérait pas.
 *
 * `handleMessageEdit` lit le plan signé, émet `message:edited`, PUIS enfile
 * pour les absents — les trois dans le MÊME `try`, dont le `catch` journalise
 * « message:edit failed » et rend une erreur au client. L'édition est déjà
 * PERSISTÉE à ce point (`message.updateMany` a rendu `{count: 1}`) : une
 * diffusion ou une lecture tombée la faisait donc disparaître pour les pairs EN
 * LIGNE **et** pour les ABSENTS, en annonçant à l'éditeur un échec sur un geste
 * réussi.
 *
 * Une énumération de sites porte DEUX affirmations — « ces sites appliquent la
 * règle » (vérifiable) et « ce sont les sites où elle s'applique » (presque
 * jamais vérifiée, leçon 261). Celui-ci s'est trouvé en relisant ce que l'import
 * partagé touchait dans le fichier, pas en cherchant le site.
 */
describe('#17026 — l’émission de `message:edited` n’emporte pas l’enfilage des absents', () => {
  let handler: MessageHandler;
  let deps: ReturnType<typeof makeDeps>;
  let socket: jest.Mocked<Socket>;
  let callback: jest.Mock<any>;
  let enqueueSpy: jest.Mock<any>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCheckLimit.mockResolvedValue(true);
    mockGetRateLimitInfo.mockReturnValue({ resetIn: 30000 });
    mockValidateSocketEvent.mockReturnValue({
      success: true,
      data: { messageId: VALID_MSG_ID, content: 'Edited content' },
    });
    mockGetCacheStore.mockReturnValue({ get: mockCacheGet, set: mockCacheSet });
    mockCacheGet.mockResolvedValue(null);
    mockCacheSet.mockResolvedValue(undefined);
    mockNormalizeConversationId.mockResolvedValue(VALID_CONV_ID);
    mockResolveMentionedUsers.mockResolvedValue([]);

    deps = makeDeps();
    handler = new MessageHandler(deps);
    socket = makeSocket();
    callback = jest.fn();

    deps.socketToUser.set('socket-1', USER_ID);
    deps.connectedUsers.set(USER_ID, {
      id: USER_ID, socketId: 'socket-1', isAnonymous: false,
      language: 'fr', resolvedLanguages: ['fr'], userId: USER_ID, participantId: PARTICIPANT_ID,
    });
    mockGetConnectedUser.mockImplementation((id: string, map: Map<string, any>) => {
      const u = map.get(id);
      return u ? { user: u, realUserId: u.id } : null;
    });

    (deps.prisma.message.findFirst as jest.Mock<any>).mockResolvedValue(makeMessageRecord());
    (deps.prisma.message.updateMany as jest.Mock<any>).mockResolvedValue({ count: 1 });
    (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
    (deps.prisma.mention.findMany as jest.Mock<any>).mockResolvedValue([]);

    // La SORTIE DURABLE, observée à sa frontière : la file elle-même n'est pas
    // câblée dans ce harnais, et c'est l'APPEL qui porte la garantie.
    enqueueSpy = jest.fn(async () => undefined) as jest.Mock<any>;
    (handler as unknown as Record<string, unknown>)._enqueueOfflineEventForParticipants = enqueueSpy;

    // `io.to(...).emit(...)` LÈVE sur `message:edited` — adaptateur ou encodeur
    // en défaut, ce que le dépôt affirme là où il s'en garde (`emitWithSeq`).
    const io = deps.io as unknown as { to: jest.Mock<any> };
    const base = io.to;
    io.to = jest.fn((room: string) => {
      const target = base(room);
      return { ...target, emit: jest.fn((event: string) => { if (event === SERVER_EVENTS.MESSAGE_EDITED) throw new Error('adapter down'); return true; }) };
    }) as jest.Mock<any>;
  });

  it('une diffusion tombée laisse l’enfilage hors ligne avoir lieu', async () => {
    await handler.handleMessageEdit(socket, { messageId: VALID_MSG_ID, content: 'Edited content' }, callback);

    expect(enqueueSpy).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'edited', messageId: VALID_MSG_ID }),
    );
  });

  it("et l'éditeur n'apprend pas un ÉCHEC sur une édition persistée", async () => {
    await handler.handleMessageEdit(socket, { messageId: VALID_MSG_ID, content: 'Edited content' }, callback);

    expect(callback).not.toHaveBeenCalledWith(expect.objectContaining({ success: false }));
  });
});

/**
 * #23639 — L'AUTEUR APPREND QUE SES MENTIONS N'ONT PAS PU ÊTRE ÉTABLIES.
 *
 * #23587 a fermé le côté serveur : une résolution en échec n'établit plus rien
 * et `editedPayload` s'abstient de recopier `validatedMentions`, donc plus rien
 * n'efface le surlignage d'un message édité. **Mais l'abstention est
 * SILENCIEUSE** — l'auteur voit son édition partir, et rien ne lui dit que son
 * `@Alice Dupont` n'a atteint personne.
 *
 * Le champ vit sur l'ACCUSÉ et nulle part ailleurs : le destinataire du signal
 * est l'AUTEUR seul, et la diffusion l'apprendrait à des lecteurs tiers que
 * cela ne regarde pas.
 *
 * **Les deux cas se mesurent sur la MÊME édition, et la seule différence est le
 * service de mentions** : sans lui, `reconcileEditedMentions` rend `UNRESOLVED`.
 * Un témoin qui n'exercerait que le cas sans service ne pourrait pas distinguer
 * « le marqueur part quand il faut » de « le marqueur part toujours ».
 */
describe('#23639 — l’accusé d’édition porte le fait « rien n’a pu être établi »', () => {
  let handler: MessageHandler;
  let deps: ReturnType<typeof makeDeps>;
  let socket: jest.Mocked<Socket>;
  let callback: jest.Mock<any>;

  const resolvingMentionService = () => ({
    extractMentionsWithParticipants: jest.fn(() => [] as string[]),
    resolveUsernames: jest.fn(async () => new Map<string, { id: string; username: string }>()),
    validateMentionPermissions: jest.fn(async () => ({ validUserIds: [] as string[] })),
    createMentions: jest.fn(async () => undefined),
  });

  const arrange = (withMentionService: boolean) => {
    jest.clearAllMocks();
    mockCheckLimit.mockResolvedValue(true);
    mockGetRateLimitInfo.mockReturnValue({ resetIn: 30000 });
    mockValidateSocketEvent.mockReturnValue({
      success: true,
      data: { messageId: VALID_MSG_ID, content: 'Edited content' },
    });
    mockGetCacheStore.mockReturnValue({ get: mockCacheGet, set: mockCacheSet });
    mockCacheGet.mockResolvedValue(null);
    mockCacheSet.mockResolvedValue(undefined);
    mockNormalizeConversationId.mockResolvedValue(VALID_CONV_ID);
    mockResolveMentionedUsers.mockResolvedValue([]);

    deps = makeDeps();
    if (withMentionService) {
      (deps as unknown as Record<string, unknown>).mentionService = resolvingMentionService();
    }
    handler = new MessageHandler(deps);
    socket = makeSocket();
    callback = jest.fn();

    deps.socketToUser.set('socket-1', USER_ID);
    deps.connectedUsers.set(USER_ID, {
      id: USER_ID, socketId: 'socket-1', isAnonymous: false,
      language: 'fr', resolvedLanguages: ['fr'], userId: USER_ID, participantId: PARTICIPANT_ID,
    });
    mockGetConnectedUser.mockImplementation((id: string, map: Map<string, any>) => {
      const u = map.get(id);
      return u ? { user: u, realUserId: u.id } : null;
    });

    (deps.prisma.message.findFirst as jest.Mock<any>).mockResolvedValue(makeMessageRecord());
    (deps.prisma.message.updateMany as jest.Mock<any>).mockResolvedValue({ count: 1 });
    (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
    (deps.prisma.mention.findMany as jest.Mock<any>).mockResolvedValue([]);
  };

  const ackData = (): Record<string, unknown> => {
    const call = callback.mock.calls.find(([arg]) => (arg as { success?: boolean })?.success === true);
    return ((call?.[0] as { data?: Record<string, unknown> })?.data) ?? {};
  };

  it('sans service de mentions — rien n’a pu être établi — l’accusé le DIT', async () => {
    arrange(false);

    await handler.handleMessageEdit(socket, { messageId: VALID_MSG_ID, content: 'Edited content' }, callback);

    expect(ackData()).toMatchObject({ messageId: VALID_MSG_ID, mentionsUnresolved: true });
  });

  it('avec un service qui RÉSOUT, l’accusé est exactement celui d’avant ce lot', async () => {
    arrange(true);

    await handler.handleMessageEdit(socket, { messageId: VALID_MSG_ID, content: 'Edited content' }, callback);

    expect(ackData()).toEqual({ messageId: VALID_MSG_ID });
  });

  it('le marqueur ne part QUE sur l’accusé : la diffusion `message:edited` ne le porte pas', async () => {
    arrange(false);

    await handler.handleMessageEdit(socket, { messageId: VALID_MSG_ID, content: 'Edited content' }, callback);

    const emitted = (deps.io.to as unknown as jest.Mock<any>).mock.results
      .flatMap((r) => ((r.value as { emit?: jest.Mock<any> })?.emit?.mock.calls ?? []))
      .filter(([event]) => event === SERVER_EVENTS.MESSAGE_EDITED)
      .map(([, payload]) => payload as Record<string, unknown>);

    expect(emitted.length).toBeGreaterThan(0);
    for (const payload of emitted) {
      expect(Object.prototype.hasOwnProperty.call(payload, 'mentionsUnresolved')).toBe(false);
    }
  });
});
