/**
 * @jest-environment node
 *
 * #19956 — un échec de pièce jointe ne laisse pas une bulle VIDE annoncée
 * « envoyée ». Trois branches, trois verdicts, observés sur la ligne
 * `Message` à travers `MessageProcessor.saveMessage` :
 *
 * - la LIAISON des pièces pré-téléversées lève  ⇒ l'envoi ÉCHOUE, la ligne est
 *   supprimée (donc le `clientMessageId` est rendu) et les pièces déjà liées
 *   sont LIBÉRÉES, pour que la reprise reconstruise un message COMPLET ;
 * - la COPIE d'une diffusion lève ⇒ même verdict, sans libération (la jumelle
 *   qui portait la règle en commentaire depuis toujours, et n'avait AUCUN
 *   témoin) ;
 * - le SCELLEMENT au repos lève APRÈS une liaison réussie ⇒ l'envoi RÉUSSIT,
 *   rien n'est supprimé, et le départ de l'audio — qui n'a aucun rattrapage —
 *   n'est pas emporté avec lui.
 *
 * Harnais repris de `MessageProcessor.copyProtection.test.ts`.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { PrismaClient, Message } from '@meeshy/shared/prisma/client';

// ── Module-level mocks ─────────────────────────────────────────────────────

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({
      info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(),
    })),
    warn: jest.fn(),
  },
  performanceLogger: {
    withTiming: jest.fn().mockImplementation((_name: unknown, fn: () => unknown) => fn()),
  },
}));

const mockFindExistingTrackingLink = jest.fn() as jest.Mock<any>;
const mockCreateTrackingLink = jest.fn() as jest.Mock<any>;
const mockCollectContentTrackingLinks = jest.fn(async () => []) as jest.Mock<any>;
// L'algorithme `<url>` vit dans `TrackingLinkService` et n'est
// testé QUE là (`TrackingLinkService.test.ts`). MessageProcessor en portait un
// second exemplaire complet ; il n'en garde que la délégation, donc c'est la
// délégation — pas l'algorithme — que ces tests décrivent. Identité par
// défaut : un test qui ne parle pas de liens voit son contenu ressortir intact.
const mockProcessExplicitLinksInContent = jest.fn(
  async ({ content }: { content: string }) => ({ processedContent: content, trackingLinks: [] })
) as jest.Mock<any>;
jest.mock('../../../../services/TrackingLinkService', () => ({
  TrackingLinkService: jest.fn().mockImplementation(() => ({
    findExistingTrackingLink: (...a: any[]) => mockFindExistingTrackingLink(...a),
    createTrackingLink: (...a: any[]) => mockCreateTrackingLink(...a),
    collectContentTrackingLinks: (...a: any[]) => mockCollectContentTrackingLinks(...a),
    processExplicitLinksInContent: (...a: any[]) => mockProcessExplicitLinksInContent(...a),
  })),
}));

const mockExtractMentions = jest.fn() as jest.Mock<any>;
const mockExtractMentionsWithParticipants = jest.fn() as jest.Mock<any>;
const mockResolveUsernames = jest.fn() as jest.Mock<any>;
const mockValidateMentionPermissions = jest.fn() as jest.Mock<any>;
const mockCreateMentions = jest.fn() as jest.Mock<any>;
jest.mock('../../../../services/MentionService', () => ({
  MentionService: jest.fn().mockImplementation(() => ({
    extractMentions: (...a: any[]) => mockExtractMentions(...a),
    extractMentionsWithParticipants: (...a: any[]) => mockExtractMentionsWithParticipants(...a),
    resolveUsernames: (...a: any[]) => mockResolveUsernames(...a),
    validateMentionPermissions: (...a: any[]) => mockValidateMentionPermissions(...a),
    createMentions: (...a: any[]) => mockCreateMentions(...a),
  })),
}));

const mockEncryptMessage = jest.fn() as jest.Mock<any>;
const mockEncryptHybridServerLayer = jest.fn() as jest.Mock<any>;
jest.mock('../../../../services/EncryptionService', () => ({
  EncryptionService: jest.fn().mockImplementation(() => ({
    encryptMessage: (...a: any[]) => mockEncryptMessage(...a),
    encryptHybridServerLayer: (...a: any[]) => mockEncryptHybridServerLayer(...a),
  })),
}));

const mockCreateMessageNotification = jest.fn() as jest.Mock<any>;
const mockCreateReplyNotification = jest.fn() as jest.Mock<any>;
const mockCreateMentionNotificationsBatch = jest.fn() as jest.Mock<any>;
jest.mock('../../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({
    createMessageNotification: (...a: any[]) => mockCreateMessageNotification(...a),
    createReplyNotification: (...a: any[]) => mockCreateReplyNotification(...a),
    createMentionNotificationsBatch: (...a: any[]) => mockCreateMentionNotificationsBatch(...a),
  })),
}));
jest.mock('../../../../services/notifications/notification-preview', () => ({
  ...(jest.requireActual('../../../../services/notifications/notification-preview') as object),
  protectedPreview: jest.fn().mockReturnValue(null),
  // Cycle 125 — la JUMELLE média de `protectedPreview` : elle décide si le FICHIER d'une pièce jointe a le droit de voyager sur le push. Doublée ICI (et non laissée au `requireActual` ci-dessus) pour que l'éventail reste isolé du verdict réel, comme avant #7093.
  maskedAttachment: jest.fn().mockReturnValue(false),
}));

jest.mock('../../../../services/message-translation/MessageTranslationService', () => ({
  MessageTranslationService: jest.fn().mockImplementation(() => ({})),
}));

const mockAssociateAttachmentsToMessage = jest.fn() as jest.Mock<any>;
jest.mock('../../../../services/attachments', () => ({
  AttachmentService: jest.fn().mockImplementation(() => ({
    associateAttachmentsToMessage: (...a: any[]) => mockAssociateAttachmentsToMessage(...a),
  })),
}));

const mockShouldProcess = jest.fn() as jest.Mock<any>;
jest.mock('../../../../utils/transcription', () => ({
  shouldProcessAudioAttachment: (...a: any[]) => mockShouldProcess(...a),
}));

const mockBuildPostReplyTo = jest.fn() as jest.Mock<any>;
jest.mock('../../../../services/messaging/postReplySnapshot', () => ({
  buildPostReplyTo: (...a: any[]) => mockBuildPostReplyTo(...a),
  POST_REPLY_SNAPSHOT_SELECT: {},
  postReplyToFromMetadata: jest.fn().mockReturnValue(null),
}));

const mockCopyAttachmentsFromMessage = jest.fn() as jest.Mock<any>;
jest.mock('../../../../services/messaging/copyAttachments', () => ({
  ...(jest.requireActual('../../../../services/messaging/copyAttachments') as object),
  copyAttachmentsFromMessage: (...a: any[]) => mockCopyAttachmentsFromMessage(...a),
}));

// `jest.requireActual` + surcharge CIBLÉE : un double partiel de ce module
// retirerait `SERVER_AT_REST_FILE_SEAL_FAILED`, que la loi importe, et
// `sendCarriesFiles`, que `saveMessage` appelle (patron du cycle 93).
const mockSealAtRest = jest.fn() as jest.Mock<any>;
jest.mock('../../../../services/messaging/sealMessageAttachments', () => ({
  ...(jest.requireActual('../../../../services/messaging/sealMessageAttachments') as object),
  requireFileSealingKey: jest.fn(async () => undefined),
  gatewaySealDeps: jest.fn(() => ({})),
  sealMessageAttachmentsAtRest: (...a: any[]) => mockSealAtRest(...a),
}));

// ── Import after all mocks ─────────────────────────────────────────────────

import { MessageProcessor } from '../../../../services/messaging/MessageProcessor';
import { MESSAGE_SCOPED_MODELS } from '../../../../services/messaging/messageScopedRows';

// ── Prisma helpers ─────────────────────────────────────────────────────────

const CONV_ID = '507f1f77bcf86cd799439011';
const SENDER_ID = '507f1f77bcf86cd799439022';
const MSG_ID = '507f1f77bcf86cd799439033';

// Module-scoped prisma mock functions so they can be re-configured per test
const convFindUnique = jest.fn() as jest.Mock<any>;
const msgCreate = jest.fn() as jest.Mock<any>;
const msgFindFirst = jest.fn() as jest.Mock<any>;
const msgFindUnique = jest.fn() as jest.Mock<any>;
const msgUpdate = jest.fn() as jest.Mock<any>;
const msgDelete = jest.fn() as jest.Mock<any>;
const attFindMany = jest.fn() as jest.Mock<any>;
const attCreate = jest.fn() as jest.Mock<any>;
const attUpdateMany = jest.fn() as jest.Mock<any>;
const partFindUnique = jest.fn() as jest.Mock<any>;
const partFindFirst = jest.fn() as jest.Mock<any>;
const partFindMany = jest.fn() as jest.Mock<any>;
const tlUpdateMany = jest.fn() as jest.Mock<any>;
const userFindUnique = jest.fn() as jest.Mock<any>;
const userFindMany = jest.fn() as jest.Mock<any>;
const prefFindMany = jest.fn() as jest.Mock<any>;
const postFindUnique = jest.fn() as jest.Mock<any>;
const scopedDeleteMany = jest.fn() as jest.Mock<any>;

const prisma: PrismaClient = {
  conversation: { findUnique: convFindUnique },
  message: { create: msgCreate, findFirst: msgFindFirst, findUnique: msgFindUnique, update: msgUpdate, delete: msgDelete },
  messageAttachment: { findMany: attFindMany, create: attCreate, updateMany: attUpdateMany },
  participant: { findUnique: partFindUnique, findFirst: partFindFirst, findMany: partFindMany },
  trackingLink: { updateMany: tlUpdateMany },
  user: { findUnique: userFindUnique, findMany: userFindMany },
  userConversationPreferences: { findMany: prefFindMany },
  post: { findUnique: postFindUnique },
  // #19956 — les dix tables qui PENDENT à un message. Le double les porte parce
  // que la production les porte : les omettre ferait passer ce harnais à côté
  // du balayage, et c'est exactement le défaut (« un double incomplet ») que ce
  // lot vient de trouver ailleurs.
  ...Object.fromEntries(MESSAGE_SCOPED_MODELS.map((m) => [m, { deleteMany: scopedDeleteMany }])),
} as unknown as PrismaClient;

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: MSG_ID,
    conversationId: CONV_ID,
    senderId: SENDER_ID,
    content: 'Hello',
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    isEncrypted: false,
    encryptionMode: null,
    encryptedContent: null,
    encryptionMetadata: null,
    replyToId: null,
    storyReplyToId: null,
    forwardedFromId: null,
    forwardedFromConversationId: null,
    isBlurred: false,
    expiresAt: null,
    isViewOnce: false,
    maxViewOnceCount: null,
    effectFlags: 0,
    deletedAt: null,
    clientMessageId: null,
    metadata: null,
    translations: null,
    validatedMentions: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    attachments: [],
    ...overrides,
  } as unknown as Message;
}

function makeProcessor(notificationService?: object): MessageProcessor {
  if (notificationService) {
    return new MessageProcessor(prisma, notificationService as never);
  }
  return new MessageProcessor(prisma);
}

function resetPrisma() {
  convFindUnique.mockReset();
  msgCreate.mockReset();
  msgFindFirst.mockReset();
  msgFindUnique.mockReset();
  msgUpdate.mockReset();
  msgDelete.mockReset();
  attFindMany.mockReset();
  attCreate.mockReset();
  attUpdateMany.mockReset();
  partFindUnique.mockReset();
  partFindFirst.mockReset();
  partFindMany.mockReset();
  tlUpdateMany.mockReset();
  userFindUnique.mockReset();
  userFindMany.mockReset();
  prefFindMany.mockReset();
  postFindUnique.mockReset();
  scopedDeleteMany.mockReset();

  // Sensible defaults
  convFindUnique.mockResolvedValue({ encryptionMode: null, encryptionEnabledAt: null, serverEncryptionKeyId: null });
  msgCreate.mockResolvedValue(makeMessage());
  msgFindFirst.mockResolvedValue(null);
  msgFindUnique.mockResolvedValue(null);
  msgUpdate.mockResolvedValue(makeMessage());
  msgDelete.mockResolvedValue(makeMessage());
  attFindMany.mockResolvedValue([]);
  attCreate.mockResolvedValue({});
  attUpdateMany.mockResolvedValue({});
  partFindUnique.mockResolvedValue(null);
  partFindFirst.mockResolvedValue(null);
  partFindMany.mockResolvedValue([]);
  tlUpdateMany.mockResolvedValue({});
  userFindUnique.mockResolvedValue(null);
  userFindMany.mockResolvedValue([]);
  prefFindMany.mockResolvedValue([]);
  postFindUnique.mockResolvedValue(null);
  scopedDeleteMany.mockResolvedValue({ count: 0 });
}

const baseData = {
  conversationId: CONV_ID,
  senderId: SENDER_ID,
  content: 'Hello world',
  originalLanguage: 'fr',
} as const;

// La projection ENTIÈRE qu'exige la lecture de protection d'une source de copie (#9572).
const ORDINARY_SOURCE = { isViewOnce: false, isBlurred: false, effectFlags: 0, ephemeralDuration: null, expiresAt: null, forwardedFromId: null, attachments: [] };

const AT_REST_REGIME = { encryptionMode: 'server', encryptionEnabledAt: new Date('2026-01-01T00:00:00Z'), serverEncryptionKeyId: 'k1' };

const flushDetached = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('MessageProcessor.saveMessage — l’échec d’une pièce jointe (#19956)', () => {
  let processor: MessageProcessor;

  beforeEach(() => {
    jest.clearAllMocks();
    resetPrisma();
    mockExtractMentions.mockReturnValue([]);
    mockExtractMentionsWithParticipants.mockReturnValue([]);
    mockResolveUsernames.mockResolvedValue(new Map());
    mockValidateMentionPermissions.mockResolvedValue({ validUserIds: [] });
    mockCreateMentions.mockResolvedValue(undefined);
    mockAssociateAttachmentsToMessage.mockResolvedValue(undefined);
    mockCopyAttachmentsFromMessage.mockResolvedValue(undefined);
    mockSealAtRest.mockResolvedValue(undefined);
    mockShouldProcess.mockReturnValue(false);
    mockBuildPostReplyTo.mockReturnValue({ id: 'post-1', type: 'STATUS' });
    processor = new MessageProcessor(prisma, undefined, {} as never);
  });

  describe('la LIAISON des pièces pré-téléversées lève', () => {
    const sendWithPieces = () =>
      processor.saveMessage({ ...baseData, content: '', attachmentIds: ['att-1', 'att-2'] } as never);

    it('fait ÉCHOUER l’envoi au lieu de rendre une bulle vide « envoyée »', async () => {
      mockAssociateAttachmentsToMessage.mockRejectedValue(new Error('link failed'));

      await expect(sendWithPieces()).rejects.toThrow('link failed');
    });

    it('supprime la ligne `Message`, donc rend le `clientMessageId` à la reprise', async () => {
      mockAssociateAttachmentsToMessage.mockRejectedValue(new Error('link failed'));

      await expect(sendWithPieces()).rejects.toThrow();

      expect(msgDelete).toHaveBeenCalledWith({ where: { id: MSG_ID } });
    });

    it('LIBÈRE les pièces déjà liées — sans quoi le rejeu reconstruirait un message amputé', async () => {
      mockAssociateAttachmentsToMessage.mockRejectedValue(new Error('link failed'));

      await expect(sendWithPieces()).rejects.toThrow();

      // #19971 — la libération rend AUSSI la protection que l'association
      // venait de poser : une pièce rendue marquée par un message qui n'existe
      // plus imposerait sa vue unique au message SUIVANT (l'association
      // n'AJOUTE que de la protection).
      expect(attUpdateMany).toHaveBeenCalledWith({
        where: { messageId: MSG_ID },
        data: { messageId: null, isViewOnce: false, isBlurred: false, effectFlags: 0 },
      });
    });

    it('efface les enveloppes libsignal, DÉJÀ parties sur le fil, avant la ligne', async () => {
      mockAssociateAttachmentsToMessage.mockRejectedValue(new Error('link failed'));

      await expect(sendWithPieces()).rejects.toThrow();

      // Les dix tables qui pendent au message sont balayées — `MessageEnvelope`
      // en tête, la seule sans relation Prisma donc sans cascade, et la seule
      // dont une orpheline est encore SERVIE par `GET /e2ee/envelopes`.
      expect(scopedDeleteMany).toHaveBeenCalledTimes(MESSAGE_SCOPED_MODELS.length);
      expect(scopedDeleteMany).toHaveBeenCalledWith({ where: { messageId: MSG_ID } });
      expect(scopedDeleteMany.mock.invocationCallOrder.at(-1)).toBeLessThan(msgDelete.mock.invocationCallOrder[0]);
    });

    it('n’est pas empêché par une table qui résiste, et ne masque pas la cause', async () => {
      mockAssociateAttachmentsToMessage.mockRejectedValue(new Error('link failed'));
      // Un délégué ABSENT lève SYNCHRONEMENT : sans garde, ce `TypeError`
      // remplacerait l'erreur d'origine, la seule qui porte la cause.
      scopedDeleteMany.mockImplementation(() => { throw new TypeError('deleteMany is not a function'); });

      await expect(sendWithPieces()).rejects.toThrow('link failed');

      expect(msgDelete).toHaveBeenCalledWith({ where: { id: MSG_ID } });
    });

    it('ne scelle rien et ne lance aucun audio sur un message qui n’existe plus', async () => {
      mockAssociateAttachmentsToMessage.mockRejectedValue(new Error('link failed'));

      await expect(sendWithPieces()).rejects.toThrow();
      await flushDetached();

      expect(mockSealAtRest).not.toHaveBeenCalled();
      expect(mockShouldProcess).not.toHaveBeenCalled();
    });

    it('ne touche à rien quand la liaison réussit', async () => {
      await processor.saveMessage({ ...baseData, content: '', attachmentIds: ['att-1'] } as never);

      expect(msgDelete).not.toHaveBeenCalled();
      expect(attUpdateMany).not.toHaveBeenCalled();
    });
  });

  describe('la COPIE d’une diffusion lève', () => {
    const SOURCE_MSG_ID = 'orig-msg-id';

    const sendCopy = () => {
      msgFindUnique.mockResolvedValue({ ...ORDINARY_SOURCE, sender: { id: SENDER_ID, userId: 'user-1' } });
      partFindUnique.mockResolvedValue({ id: SENDER_ID, userId: 'user-1' });
      return processor.saveMessage({ ...baseData, copyAttachmentsFromMessageId: SOURCE_MSG_ID } as never);
    };

    it('fait ÉCHOUER l’envoi et supprime la ligne `Message`', async () => {
      mockCopyAttachmentsFromMessage.mockRejectedValue(new Error('copy failed'));

      await expect(sendCopy()).rejects.toThrow('copy failed');

      expect(msgDelete).toHaveBeenCalledWith({ where: { id: MSG_ID } });
    });

    it('ne LIBÈRE rien : les lignes recopiées sont nées avec ce message', async () => {
      mockCopyAttachmentsFromMessage.mockRejectedValue(new Error('copy failed'));

      await expect(sendCopy()).rejects.toThrow();

      // `MessageAttachment.message` est `onDelete: Cascade` (schema.prisma) et
      // Prisma l'émule côté client sur MongoDB : les lignes recopiées partent
      // avec le message. Il n'y a rien à rendre — elles n'ont pas d'autre vie.
      expect(attUpdateMany).not.toHaveBeenCalled();
    });

    // CHANGEMENT DE RÉGIME, dit à voix haute : avant #19956, `await sealFiles()`
    // vivait ICI hors de tout `try`, donc un échec de scellement propageait et
    // faisait échouer la diffusion en laissant la ligne ET ses copies — un
    // état que personne ne nettoyait. Il suit désormais la même loi que la
    // branche des pièces pré-téléversées.
    it('un SCELLEMENT qui lève ne fait plus échouer la diffusion (régime aligné)', async () => {
      convFindUnique.mockResolvedValue(AT_REST_REGIME);
      msgFindUnique.mockResolvedValue({ ...ORDINARY_SOURCE, sender: { id: SENDER_ID, userId: 'user-1' } });
      partFindUnique.mockResolvedValue({ id: SENDER_ID, userId: 'user-1' });
      mockSealAtRest.mockRejectedValue(new Error('keyring unavailable'));

      await expect(
        processor.saveMessage({ ...baseData, content: '', copyAttachmentsFromMessageId: SOURCE_MSG_ID } as never)
      ).resolves.toMatchObject({ id: MSG_ID });

      expect(msgDelete).not.toHaveBeenCalled();
    });
  });

  describe('le SCELLEMENT au repos lève APRÈS une liaison réussie', () => {
    const sendSealed = () => {
      convFindUnique.mockResolvedValue(AT_REST_REGIME);
      return processor.saveMessage({ ...baseData, content: '', attachmentIds: ['att-1'] } as never);
    };

    it('ne fait PAS échouer l’envoi : les pièces sont liées, le rattrapage rejoue le scellement', async () => {
      mockSealAtRest.mockRejectedValue(new Error('keyring unavailable'));

      await expect(sendSealed()).resolves.toMatchObject({ id: MSG_ID });
    });

    it('ne supprime rien et ne libère rien', async () => {
      mockSealAtRest.mockRejectedValue(new Error('keyring unavailable'));

      await sendSealed();

      expect(msgDelete).not.toHaveBeenCalled();
      expect(attUpdateMany).not.toHaveBeenCalled();
    });

    it('n’emporte PAS le départ de l’audio, qui n’a aucun rattrapage', async () => {
      mockSealAtRest.mockRejectedValue(new Error('keyring unavailable'));
      attFindMany.mockResolvedValue([{ id: 'att-1', mimeType: 'audio/m4a', fileUrl: 'u', filePath: '/p', duration: 1000, metadata: null, transcription: null }]);

      await sendSealed();
      await flushDetached();

      expect(mockShouldProcess).toHaveBeenCalled();
    });
  });

  describe('une messagerie déclarée se juge sur l’envoi (#21180)', () => {
    const CALL_ID = '65a1b2c3d4e5f60718293a4b';
    const callFindUnique = jest.fn() as jest.Mock<any>;
    const callUpdateMany = jest.fn() as jest.Mock<any>;
    const withCalls = { ...prisma, callSession: { findUnique: callFindUnique, updateMany: callUpdateMany } } as unknown as PrismaClient;
    const sendVoicemail = () =>
      new MessageProcessor(withCalls, undefined, {} as never).saveMessage({ ...baseData, content: '', attachmentIds: ['att-vm'] } as never);

    beforeEach(() => {
      callFindUnique.mockReset().mockResolvedValue({
        conversationId: '507f1f77bcf86cd7994390ff', initiatorId: 'caller', mode: 'p2p', status: 'missed', endReason: 'missed',
        answeredAt: null, startedAt: new Date(Date.now() - 60_000), endedAt: new Date(Date.now() - 30_000), voicemailMessageId: null,
      });
      callUpdateMany.mockReset().mockResolvedValue({ count: 1 });
      attFindMany.mockImplementation(async (args: any) =>
        args?.where?.audioKind === 'voicemail' ? [{ id: 'att-vm', voicemailCallId: CALL_ID }] : []);
    });

    // #21241 — LA NEUTRALISATION A LIEU AVANT LA LIAISON, et c'est elle qu'on
    // observe ici. Ce témoin attestait une rétrogradation écrite APRÈS la
    // liaison, c'est-à-dire une pièce qui avait été lisible comme messagerie —
    // avec un `voicemailCallId` choisi par l'expéditeur — pendant toute la
    // fenêtre entre les deux écritures. La pièce part désormais au défaut sûr
    // et n'est PROMUE que si le jugement l'admet ; refusée, il n'y a plus rien
    // à écrire.
    it('écrit le défaut sûr AVANT la liaison, et ne promeut pas une messagerie d’une autre conversation', async () => {
      await sendVoicemail();

      expect(attUpdateMany).toHaveBeenCalledWith({
        where: {
          id: { in: ['att-vm'] },
          audioKind: 'voicemail',
          OR: [{ messageId: null }, { messageId: { isSet: false } }],
        },
        data: { audioKind: 'voice', voicemailCallId: null },
      });
      expect(attUpdateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { audioKind: 'voicemail', voicemailCallId: CALL_ID } }),
      );
      expect(callUpdateMany).not.toHaveBeenCalled();
    });

    // L'autre moitié de la même propriété : admise, la messagerie est PROMUE,
    // et seulement là.
    it('promeut la messagerie admise, après la liaison', async () => {
      // L'appel manqué de CETTE conversation, lancé par CET expéditeur : le
      // seul cas que `voicemailRefusal` admet.
      partFindUnique.mockResolvedValue({ id: SENDER_ID, userId: 'caller' });
      // `conversation.findUnique` sert DEUX lectures de ce chemin — le régime de
      // chiffrement et le TYPE que le jugement exige : le double doit porter les
      // deux, sans quoi le jugement refuse pour « pas un tête-à-tête ».
      convFindUnique.mockResolvedValue({ type: 'direct', encryptionMode: null, encryptionEnabledAt: null, serverEncryptionKeyId: null });
      callFindUnique.mockResolvedValue({
        conversationId: CONV_ID, initiatorId: 'caller', mode: 'p2p', status: 'missed', endReason: 'missed',
        answeredAt: null, startedAt: new Date(Date.now() - 60_000), endedAt: new Date(Date.now() - 30_000), voicemailMessageId: null,
      });

      await sendVoicemail();

      expect(attUpdateMany).toHaveBeenCalledWith({
        where: { id: 'att-vm', messageId: MSG_ID },
        data: { audioKind: 'voicemail', voicemailCallId: CALL_ID },
      });
    });

    it('ne réserve aucun appel pour un message dont la liaison a échoué', async () => {
      mockAssociateAttachmentsToMessage.mockRejectedValue(new Error('link failed'));

      await expect(sendVoicemail()).rejects.toThrow('link failed');

      expect(callFindUnique).not.toHaveBeenCalled();
      expect(callUpdateMany).not.toHaveBeenCalled();
    });
  });
});
