/**
 * ## Le chemin d'ENVOI interroge la porte des LIENS (#20970)
 *
 * `mention:created` porte le TEXTE d'un message vers une room PERSONNELLE.
 * #20897 avait posé la mort du lien d'entrée (#20896) dans
 * `socketio/emitMentionCreated.ts`, et écrit que « le chemin d'envoi l'émet
 * déjà ». Il ne l'émettait pas : il émettait son PROPRE bloc, deux fois, à deux
 * fichiers de l'unité — `MessageHandler.broadcastNewMessage` et
 * `MeeshySocketIOManager._broadcastNewMessage` — avec la seule demande en
 * attente et l'auto-mention.
 *
 * Donc : Bob, INSCRIT, entré dans la conversation par un lien dont `expiresAt`
 * est passé. L'échéance ne touche ni `isActive` ni `bannedAt`, sa participation
 * est VIVANTE, et `validateMentionPermissions` le valide. Alice envoie un
 * message NEUF « @bob <secret> » : la charge partait sur `user:u-bob` avec le
 * texte intégral, pendant que `GET /conversations/:id/messages` lui répond
 * `403 SHARE_LINK_EXPIRED`.
 *
 * ### Ce que CE fichier prouve, et ce qu'il ne prouve pas
 *
 * Il prouve par la VALEUR, à travers la vraie méthode `broadcastNewMessage` et
 * la vraie unité (aucun `jest.mock` sur `emitMentionCreated`), que le texte ne
 * part plus vers ce lecteur, et qu'un membre ordinaire du même envoi est servi.
 *
 * Il ne prouve rien du SECOND émetteur : construire `MeeshySocketIOManager`
 * demande quarante doubles de modules (sa propre suite en porte 650 lignes), et
 * un témoin écrit ici sur l'émetteur déjà gardé ne pourrait pas tomber pour
 * l'autre. Ce qui tient le second site est le cliquet
 * `__tests__/mention-created-emission-sites-20970.test.ts` — inventaire EXACT
 * d'un seul site d'émission dans tout `src/` — plus les témoins de valeur de
 * l'unité elle-même (`socketio/__tests__/emitMentionCreated.recipients.test.ts`).
 * **C'est une preuve de CÂBLAGE, pas de valeur, et la dire telle est le point :
 * un témoin de la loi et de la fonction ne dit rien du câblage** (leçon du
 * 2026-11-29).
 *
 * ### Ce que ce harnais a MESURÉ à côté, et qui n'est pas ce lot (#20968)
 *
 * Le même envoi fait partir `conversation:updated` vers `user:<bob>` — la room
 * PERSONNELLE du lecteur au lien ÉCHU — avec
 * `lastMessagePreview: '@bob @carol le code du coffre est 4815'`, soit le texte
 * INTÉGRAL du message. Cet éventail-là (`postMessageSyncFanOut`) n'a aucune
 * clause de lien, et ce n'est pas `mention:created` : il relève de #20968, dont
 * l'arbitrage — fermer à la JONCTION ou par ÉMISSION — attend le porteur. Le
 * noter ici plutôt que de l'y geler : **un témoin qui fixe une fuite la
 * documente comme voulue.**
 *
 * ### Le double HONORE le `where`
 *
 * L'unité lit deux fois les participations — l'audience VIVANTE sous
 * `PARTICIPATION_VIVANTE`, et les porteurs d'une DEMANDE sans aucune clause
 * d'activité. Un double qui rend la même liste aux deux reste VERT quelle que
 * soit la population lue : c'est l'angle mort mesuré trois fois pendant #20897.
 * Ici la seconde lecture se distingue par `messageRequestAt` dans le `where`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Socket } from 'socket.io';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

jest.mock('../../../utils/logger-enhanced', () => {
  // `child()` est RÉCURSIF : plusieurs unités de la chaîne en dérivent leur
  // propre journal (`conversationAudienceRooms`, `readershipAudienceRooms`), et
  // un double sans cette méthode fait échouer la suite au CHARGEMENT — sans
  // jamais atteindre un seul témoin.
  const journal: any = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  journal.child = jest.fn(() => journal);
  return {
    enhancedLogger: journal,
    performanceLogger: { start: jest.fn(() => ({ end: jest.fn() })), end: jest.fn() },
  };
});

const mockNormalizeConversationId = jest.fn() as jest.Mock<any>;
const mockGetConnectedUser = jest.fn() as jest.Mock<any>;
jest.mock('../../utils/socket-helpers', () => ({
  normalizeConversationId: (...a: any[]) => mockNormalizeConversationId(...a),
  getConnectedUser: (...a: any[]) => mockGetConnectedUser(...a),
}));

jest.mock('../../utils/message-payload-filter', () => ({
  groupSocketsByLanguage: jest.fn(() => []),
  filterMessagePayloadForLanguages: jest.fn((p: unknown) => p),
}));

const mockResolveUsernamesToIds = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/MentionService', () => ({
  resolveMentionedUsers: jest.fn(async () => []),
  resolveUsernamesToIds: (...a: any[]) => mockResolveUsernamesToIds(...a),
}));

jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: jest.fn(() => ({ get: jest.fn(async () => null), set: jest.fn(async () => undefined) })),
}));

jest.mock('../../../services/ConversationStatsService', () => ({
  conversationStatsService: { updateOnNewMessage: jest.fn(async () => undefined) },
}));

jest.mock('../../../services/ConversationMessageStatsService', () => ({
  conversationMessageStatsService: { onNewMessage: jest.fn(async () => undefined) },
}));

jest.mock('../../serializeAttachmentForSocket', () => ({
  serializeAttachmentForSocket: (a: unknown) => a,
  serializeMessageAttachmentsForSocket: (l: unknown) => (Array.isArray(l) ? l : []),
}));

jest.mock('../../../services/messaging/postReplySnapshot', () => ({
  buildPostReplyTo: jest.fn(() => null),
  postReplyToFromMetadata: jest.fn(() => null),
}));

import { makeChainableIO } from '../../../__tests__/helpers/chainable-io';
import { MessageHandler, type MessageHandlerDependencies } from '../MessageHandler';

const CONV = 'a1b2c3d4e5f6a1b2c3d4e5f6';
const ALICE_PARTICIPANT = 'part0011223344556677889900';
const ALICE_USER = 'user0011223344556677889900';
const BOB = 'bob00112233445566778899aa';
const CAROL = 'carol0112233445566778899b';
const NOW = new Date('2026-11-29T12:00:00.000Z');
const JADIS = new Date('2026-11-01T12:00:00.000Z');
const SECRET = '@bob @carol le code du coffre est 4815';

type LigneParticipation = {
  readonly id: string;
  readonly userId: string;
  readonly isActive?: boolean;
  readonly messageRequestAt?: Date | null;
  readonly shareLinkId?: string | null;
  readonly joinedAt?: Date | null;
  readonly anonymousSession?: { readonly shareLinkId?: string | null } | null;
};

/**
 * Les lignes de la conversation : Bob entré par un lien ÉCHU, Carol membre
 * pleine. Alice, l'expéditrice, n'a pas à y figurer — l'unité ne lit que les
 * NOMMÉS.
 */
const LIGNES: readonly LigneParticipation[] = [
  { id: 'p-bob', userId: BOB, isActive: true, messageRequestAt: null, shareLinkId: 'lien-echu', joinedAt: JADIS, anonymousSession: null },
  { id: 'p-carol', userId: CAROL, isActive: true, messageRequestAt: null, shareLinkId: null, joinedAt: JADIS, anonymousSession: null },
];

const prismaDouble = () => {
  const readerReads: any[] = [];
  const participant = {
    findMany: jest.fn<any>(async (args: any) => {
      readerReads.push(args);
      const where = args?.where ?? {};
      // **La SECONDE lecture, celle des demandes en attente** : elle se
      // distingue par `messageRequestAt` dans son `where`, et elle n'a AUCUNE
      // clause d'activité. Les deux doivent rendre des listes différentes,
      // sinon aucun des deux prédicats n'est mesuré.
      if ('messageRequestAt' in where) {
        return LIGNES.filter((l) => l.messageRequestAt instanceof Date).map((l) => ({ userId: l.userId }));
      }
      // L'audience VIVANTE, bornée aux nommés par le `AND` de l'unité.
      const nommes = nomsDemandes(where);
      return LIGNES.filter((l) => l.isActive !== false).filter((l) => nommes === null || nommes.includes(l.userId));
    }),
    findFirst: jest.fn<any>(async () => null),
  };
  return {
    readerReads,
    prisma: {
      participant,
      message: { findUnique: jest.fn<any>(async () => ({ translations: [] })) },
      conversation: { findUnique: jest.fn<any>(async () => null) },
      user: { findMany: jest.fn<any>(async () => []) },
      post: { findUnique: jest.fn<any>(async () => null) },
      conversationShareLink: {
        findMany: jest.fn<any>(async () => [
          // ÉCHU, et c'est la SEULE mort qui retire un inscrit (#20896 (2)).
          { id: 'lien-echu', expiresAt: JADIS, isActive: true, guestRevocationPendingAt: null },
        ]),
      },
    } as unknown as jest.Mocked<PrismaClient>,
  };
};

/** Les `User.id` que le `AND` de l'unité a posés, s'il en a posé. */
const nomsDemandes = (where: any): readonly string[] | null => {
  const clauses = [where, ...(Array.isArray(where?.AND) ? where.AND : [])];
  for (const clause of clauses) {
    const demande = clause?.userId?.in;
    if (Array.isArray(demande)) return demande;
  }
  return null;
};

const message = () => ({
  id: 'msg-envoi-1',
  conversationId: CONV,
  senderId: ALICE_PARTICIPANT,
  content: SECRET,
  originalLanguage: 'fr',
  messageType: 'text',
  createdAt: NOW,
  replyToId: null,
  storyReplyToId: null,
  forwardedFromId: null,
  isEncrypted: false,
  validatedMentions: ['bob', 'carol'],
  sender: { id: ALICE_PARTICIPANT, userId: ALICE_USER, displayName: 'Alice', username: 'alice', avatar: null, type: 'user' },
  attachments: [],
  translations: [],
});

const monte = () => {
  const io = makeChainableIO();
  const { prisma, readerReads } = prismaDouble();
  const deps = {
    io,
    prisma,
    messagingService: { handleMessage: jest.fn() },
    translationService: {},
    statusService: { updateLastSeen: jest.fn() },
    notificationService: { createMessageNotification: jest.fn() },
    connectedUsers: new Map<string, any>(),
    socketToUser: new Map<string, string>(),
    stats: { messages_processed: 0, errors: 0 },
    agentClient: null,
    attachmentService: { getAttachment: jest.fn(), getAttachmentsByIds: jest.fn(async () => []) },
    readStatusService: {
      measureUnreadCountsForParticipants: jest.fn(async () => ({ counts: new Map(), complete: true })),
      markMessagesAsReceived: jest.fn(),
      getLatestMessageSummary: jest.fn(),
    },
    privacyPreferencesService: {
      shouldShowReadReceipts: jest.fn(async () => false),
      getPreferencesForUsers: jest.fn(async () => new Map()),
    },
  } as unknown as MessageHandlerDependencies;

  return { io, readerReads, handler: new MessageHandler(deps) };
};

const socket = { id: 'socket-1', emit: jest.fn(), broadcast: { to: jest.fn(() => ({ emit: jest.fn() })) } } as unknown as jest.Mocked<Socket>;

describe('MessageHandler.broadcastNewMessage — `mention:created` et la porte des liens (#20970)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNormalizeConversationId.mockImplementation(async (id: string) => id);
    mockGetConnectedUser.mockReturnValue({ id: ALICE_USER, userId: ALICE_USER, participantId: ALICE_PARTICIPANT, isAnonymous: false, language: 'fr', resolvedLanguages: ['fr'] });
    mockResolveUsernamesToIds.mockResolvedValue([BOB, CAROL]);
  });

  it('ne porte pas le texte vers l\'inscrit entré par un lien ÉCHU, et sert le membre plein', async () => {
    const { io, handler } = monte();

    await handler.broadcastNewMessage(message() as any, CONV, socket);

    const mentions = io._sendsFor(SERVER_EVENTS.MENTION_CREATED);
    expect(mentions.flatMap((envoi) => envoi.rooms)).toEqual([ROOMS.user(CAROL)]);
    expect(mentions.map((envoi) => (envoi.payload as any).mentionedUserId)).toEqual([CAROL]);
    // Et le SECRET ne voyage dans AUCUNE charge `mention:created`, pas
    // seulement « pas vers Bob » : la question de la leçon 275 est ce que la
    // charge TRANSPORTE, et un texte servi à la mauvaise room serait le même
    // défaut déplacé.
    expect(JSON.stringify(mentions.filter((envoi) => envoi.rooms.includes(ROOMS.user(BOB))))).not.toContain('4815');
  });

  it('demande bien au LIEN, sur une lecture qui porte la projection de la loi', async () => {
    const { readerReads, handler } = monte();

    await handler.broadcastNewMessage(message() as any, CONV, socket);

    // La lecture de l'audience VIVANTE de l'unité : celle qui n'a pas
    // `messageRequestAt` dans son `where` mais borne les nommés.
    const lectureVivante = readerReads.find((appel) => nomsDemandes(appel?.where ?? {}) !== null);
    expect(lectureVivante).toBeDefined();
    // La projection SANS laquelle la garde serait inerte sans qu'aucun témoin
    // ne rougisse : un champ non projeté vaut `undefined`, donc son prédicat ne
    // se déclenche jamais (#20906).
    expect(lectureVivante.select).toMatchObject({
      userId: true,
      messageRequestAt: true,
      shareLinkId: true,
      joinedAt: true,
      anonymousSession: { select: { shareLinkId: true } },
    });
  });

  it('annonce toujours le `senderId` du fil — l\'auteur quand il est inscrit', async () => {
    const { io, handler } = monte();

    await handler.broadcastNewMessage(message() as any, CONV, socket);

    expect(io._payloadFor(SERVER_EVENTS.MENTION_CREATED)).toMatchObject({ senderId: ALICE_USER, conversationId: CONV });
  });
});
