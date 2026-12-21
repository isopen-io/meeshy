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
 * ### Ce que CE fichier prouve — l'ÉVÉNEMENT, pas le CHEMIN
 *
 * Il prouve par la VALEUR, à travers la vraie méthode `broadcastNewMessage` et
 * la vraie unité (aucun `jest.mock` sur `emitMentionCreated`), que
 * **`mention:created` ne porte plus le texte vers ce lecteur**, et qu'un membre
 * ordinaire du même envoi est servi.
 *
 * **Il ne prouve PAS que « le chemin d'envoi n'envoie plus le texte au lien
 * mort », et cette phrase serait fausse aux deux tiers.** Le même appel fait
 * partir TROIS charges qui portent la même chaîne, et le lot n'en ferme qu'une.
 * Mesuré sur ce harnais (audit adversarial du 2026-11-29) :
 *
 * | canal | atteint le lecteur au lien échu ? | pourquoi |
 * |---|---|---|
 * | `mention:created` | **non, depuis ce lot** | la loi des nommés |
 * | `message:new` → `conversation:<id>` | **OUI** | `joinUserConversations` ne regarde que `PARTICIPATION_VIVANTE`, et l'échéance d'un lien ne touche ni `isActive` ni `bannedAt` (`handlers/join-user-conversations.ts`) |
 * | `conversation:updated` → `user:<id>` | **OUI** | `lastMessagePreview` porte le texte intégral, sans clause de lien |
 * | l'enfilage hors ligne 48 h | **OUI** | `postMessageSyncFanOut` appelle `enqueueForOfflineParticipants` sans `excludedQueueKeys` |
 *
 * Sur un fil où ce lecteur est présent, il reçoit donc le texte de CHAQUE
 * message par la room de conversation — pas seulement de ceux qui le nomment.
 * Le gain de ce lot est réel mais ÉTROIT : il ferme le canal le plus ciblé.
 * Les trois autres relèvent de **#20968**, dont l'arbitrage — fermer à la
 * JONCTION ou par ÉMISSION — attend le porteur, et dont le mécanisme existe
 * déjà (`loadAdmittedAudience` rend `excludedKeys` précisément pour cela).
 *
 * Le noter ici plutôt que de l'y geler : **un témoin qui fixe une fuite la
 * documente comme voulue.**
 *
 * ### Le SECOND émetteur : qui le tient vraiment
 *
 * `MeeshySocketIOManager._broadcastNewMessage` n'a pas de témoin dans CE
 * fichier : son harnais demande une quarantaine de doubles de modules (sa suite
 * en porte ~650 lignes de préambule) et le cliquet des tailles gèle ce fichier.
 * Un fichier à part ≤ 1000 lignes reste possible — **c'est un coût refusé, pas
 * une impossibilité** (#21017).
 *
 * Ce qui tient son CÂBLAGE est sa propre suite : `MeeshySocketIOManager.test.ts`
 * aux lignes 2581, 2602 et 6956 — mesuré, les trois tombent quand on neutralise
 * l'appel (`if (false && …)`). **Le cliquet d'inventaire, lui, ne le tient PAS**
 * et il ne faut pas le lire ainsi : neutraliser l'appel ne déplace aucune
 * occurrence du nom d'événement, donc le laisse VERT. Il interdit un SEPTIÈME
 * bloc déplié, et c'est tout — ce qui est utile et différent.
 *
 * Ce que ces trois témoins ne voient pas : la porte des liens. Leur double pose
 * `participant.findMany.mockResolvedValue([])` pour les DEUX lectures, soit
 * exactement l'angle mort décrit juste en dessous.
 *
 * ### Ce que le double de CE fichier honore du `where`, exactement
 *
 * L'unité lit deux fois les participations — l'audience VIVANTE sous
 * `PARTICIPATION_VIVANTE`, et les porteurs d'une DEMANDE sans aucune clause
 * d'activité. Un double qui rend la même liste aux deux reste VERT quelle que
 * soit la population lue : c'est l'angle mort mesuré trois fois pendant #20897.
 *
 * Ce double honore **`userId.in`** (la borne des nommés, y compris sous le
 * `AND` que `scanLiveParticipants` impose) et **discrimine les deux lectures**
 * sur la présence de `messageRequestAt` dans le `where`. Il ne modélise ni
 * `bannedAt`, ni `take`, ni `conversationId` : ce que la perte de
 * `PARTICIPATION_VIVANTE` coûte est gardé ailleurs
 * (`services/messaging/__tests__/mentionRecipients.test.ts`,
 * `socketio/__tests__/emitMentionCreated.recipients.test.ts` — mesuré, trois
 * témoins y tombent). Dire « le double honore le `where` » tout court serait
 * plus large que ce qu'il prouve.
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
      readersWithholdingTrace: async () => new Set<string>(), shouldShowReadReceipts: jest.fn(async () => false),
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
    // **L'UNICITÉ est assertée, pas supposée.** Un `find` latcherait sur l'autre
    // lecture de l'unité — celle des demandes en attente est bornée par le même
    // `userId.in` — et le témoin passerait en relisant le `select` d'une
    // lecture qui n'est pas celle de la loi. Le discriminant est donc la
    // PRÉSENCE de `messageRequestAt` dans le `where`, comme pour le double.
    const lectures = readerReads.filter((appel) => nomsDemandes(appel?.where ?? {}) !== null);
    const vivantes = lectures.filter((appel) => !('messageRequestAt' in (appel?.where ?? {})));
    expect(vivantes).toHaveLength(1);
    const lectureVivante = vivantes[0];

    // Et la clause elle-même, relue sur l'appel RÉEL : c'est la seule chose qui
    // dise que `PARTICIPATION_VIVANTE` a bien atteint la base. Le double de ce
    // fichier ne modélise pas `bannedAt` — asserter la REQUÊTE est ce qui
    // rattrape cette borne, et c'est la leçon de #20969 : un témoin de requête
    // et un témoin de valeur ne se subsument jamais.
    expect(lectureVivante.where).toMatchObject({
      conversationId: CONV,
      isActive: true,
      OR: [{ bannedAt: null }, { bannedAt: { isSet: false } }],
    });

    // La SECONDE lecture, celle des demandes, n'a AUCUNE clause d'activité —
    // `messageRequestAt` survit sur des lignes que l'audience vivante ne voit
    // plus (`delete-for-me.ts`, `leave.ts`, `participant-ban-core.ts` écrivent
    // `isActive: false` sans l'effacer). Déplacer une garde vers un site unique
    // change aussi ce qu'elle LIT.
    const demandes = lectures.filter((appel) => 'messageRequestAt' in (appel?.where ?? {}));
    expect(demandes).toHaveLength(1);
    expect(demandes[0].where).not.toHaveProperty('isActive');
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
