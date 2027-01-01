/**
 * #14678 — la copie vocale du talkie s’efface après 30 jours.
 *
 * Le témoin passe par `saveMessage`, point de convergence des envois : il
 * observe ce qui est ÉCRIT (durée et échéance interne), jamais un calcul
 * intermédiaire. Le marqueur lu est `MessageAttachment.audioKind`, déclaré
 * par le client à l’upload : `talkie` pour une copie, `voice` pour un
 * enregistrement explicite. Un vocal explicite garde la rétention ordinaire ;
 * seule la copie talkie devient éphémère, par la loi existante.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import type { PrismaClient, Message } from '@meeshy/shared/prisma/client';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })),
    warn: jest.fn(),
  },
  performanceLogger: {
    withTiming: jest.fn().mockImplementation((_name: unknown, fn: () => unknown) => fn()),
  },
}));

const mockProcessExplicitLinksInContent = jest.fn(
  async ({ content }: { content: string }) => ({ processedContent: content, trackingLinks: [] })
) as jest.Mock<any>;
const mockCollectContentTrackingLinks = jest.fn(async () => []) as jest.Mock<any>;
jest.mock('../../../../services/TrackingLinkService', () => ({
  TrackingLinkService: jest.fn().mockImplementation(() => ({
    findExistingTrackingLink: jest.fn(),
    createTrackingLink: jest.fn(),
    collectContentTrackingLinks: (...a: any[]) => mockCollectContentTrackingLinks(...a),
    processExplicitLinksInContent: (...a: any[]) => mockProcessExplicitLinksInContent(...a),
  })),
}));

jest.mock('../../../../services/MentionService', () => ({
  MentionService: jest.fn().mockImplementation(() => ({
    extractMentions: jest.fn().mockReturnValue([]),
    extractMentionsWithParticipants: jest.fn().mockReturnValue([]),
    resolveUsernames: jest.fn(async () => new Map()),
    validateMentionPermissions: jest.fn(async () => ({ validUserIds: [] })),
    createMentions: jest.fn(),
  })),
}));

jest.mock('../../../../services/EncryptionService', () => ({
  EncryptionService: jest.fn().mockImplementation(() => ({
    encryptMessage: jest.fn(),
    encryptHybridServerLayer: jest.fn(),
  })),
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

jest.mock('../../../../utils/transcription', () => ({
  shouldProcessAudioAttachment: () => true,
}));

import { MessageProcessor } from '../../../../services/messaging/MessageProcessor';
import { startEphemeralCountdowns } from '../../../../services/messaging/ephemeralCountdown';
import { createFakeE2EEStore } from '../../../../services/e2ee/__tests__/fake-e2ee-store';

const CONV_ID = '507f1f77bcf86cd799439011';
const SENDER_ID = '507f1f77bcf86cd799439022';
const MSG_ID = '507f1f77bcf86cd799439033';
const SOURCE_ID = '507f1f77bcf86cd799439044';
const SENDER_USER_ID = '507f1f77bcf86cd799439055';
const SENDER_SESSION = '507f1f77bcf86cd799439066';
const RECIPIENT_PARTICIPANT = '507f1f77bcf86cd799439077';
const RECIPIENT_USER = '507f1f77bcf86cd799439088';

const E2EE = { encryptionMode: 'e2ee', encryptionEnabledAt: new Date('2026-01-01T00:00:00Z'), serverEncryptionKeyId: null };
const CLEAR = { encryptionMode: null, encryptionEnabledAt: null, serverEncryptionKeyId: null };

const DAY_SECONDS = 24 * 60 * 60;
const THIRTY_DAYS_SECONDS = 30 * DAY_SECONDS;
const SEVEN_DAYS_MS = 7 * DAY_SECONDS * 1000;
const RETENTION_ENV = 'TALKIE_COPY_RETENTION_DAYS';

type AudioRow = {
  readonly id: string;
  readonly mimeType: string;
  readonly fileUrl: string;
  readonly filePath: string;
  readonly duration: number;
  readonly metadata: null;
  readonly transcription: null;
  readonly audioKind?: string;
};

const audio = (id: string, audioKind?: string): AudioRow => ({
  id,
  mimeType: 'audio/mp4',
  fileUrl: `https://cdn/${id}.m4a`,
  filePath: `/uploads/${id}.m4a`,
  duration: 10,
  metadata: null,
  transcription: null,
  ...(audioKind ? { audioKind } : {}),
});

function harness(regime: typeof E2EE | typeof CLEAR, attachmentsById: Readonly<Record<string, AudioRow>> = {}) {
  const created = (data: Record<string, unknown>) => ({
    id: MSG_ID, conversationId: CONV_ID, senderId: SENDER_ID, messageType: 'text', attachments: [],
    createdAt: new Date(), ...data,
  }) as unknown as Message;
  const store = createFakeE2EEStore();
  store.collections.E2EEDevice.insert({ userId: SENDER_USER_ID, deviceId: 1, registrationId: 7, sessionId: SENDER_SESSION });
  const rows = () => Object.values(attachmentsById);
  const prisma = {
    e2EEDevice: store.prisma.e2EEDevice,
    messageEnvelope: store.prisma.messageEnvelope,
    conversation: { findUnique: jest.fn<any>().mockResolvedValue(regime) },
    message: {
      create: jest.fn<any>().mockImplementation(async ({ data }: any) => created(data)),
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findUnique: jest.fn<any>().mockResolvedValue(null),
      update: jest.fn<any>().mockResolvedValue({}),
      delete: jest.fn<any>().mockResolvedValue({}),
    },
    messageAttachment: {
      findMany: jest.fn<any>().mockImplementation(async (args: any) => {
        const where = args?.where ?? {};
        if (where.id?.in) {
          return where.id.in
            .map((id: string) => attachmentsById[id])
            .filter((row: AudioRow | undefined): row is AudioRow => Boolean(row))
            .filter((row: AudioRow) => !where.audioKind || row.audioKind === where.audioKind);
        }
        if (where.messageId === SOURCE_ID || where.messageId?.in?.includes?.(SOURCE_ID)) return rows();
        if (where.messageId === MSG_ID) return rows();
        return rows();
      }),
      create: jest.fn<any>().mockResolvedValue({}),
      updateMany: jest.fn<any>().mockResolvedValue({}),
    },
    participant: {
      findUnique: jest.fn<any>().mockResolvedValue({ userId: SENDER_USER_ID }),
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    trackingLink: { updateMany: jest.fn<any>().mockResolvedValue({}) },
    user: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    post: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(prisma),
  };
  const processAudioAttachment = jest.fn<any>().mockResolvedValue(undefined);
  const processor = new MessageProcessor(prisma as unknown as PrismaClient, undefined, { processAudioAttachment } as never);
  return { prisma, processor, processAudioAttachment };
}

const send = { conversationId: CONV_ID, senderId: SENDER_ID, content: '', originalLanguage: 'fr' } as const;
const sealed = {
  encryptedContent: 'libsignal-v1',
  encryptionMetadata: { mode: 'e2ee', ciphertext: 'libsignal-v1', protocol: 'libsignal-v1', senderDeviceId: 1 },
  e2eeRelay: { protocol: 'libsignal-v1', senderDeviceId: 1, sessionId: SENDER_SESSION, envelopes: [], unapprovedOwnDevices: [] },
} as const;
const flush = () => new Promise((resolve) => setImmediate(resolve));

type WrittenData = { readonly ephemeralDuration?: number | null; readonly expiresAt?: Date | null };
const written = (prisma: ReturnType<typeof harness>['prisma']): WrittenData =>
  prisma.message.create.mock.calls[0][0].data as WrittenData;

const sendAudio = async (
  attachment: AudioRow,
  extra: Record<string, unknown> = {},
): Promise<WrittenData> => {
  const { prisma, processor } = harness(CLEAR, { [attachment.id]: attachment });
  await processor.saveMessage({ ...send, attachmentIds: [attachment.id], ...extra });
  await flush();
  return written(prisma);
};

const originalRetentionEnv = process.env[RETENTION_ENV];

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env[RETENTION_ENV];
});

afterEach(() => {
  if (originalRetentionEnv === undefined) delete process.env[RETENTION_ENV];
  else process.env[RETENTION_ENV] = originalRetentionEnv;
});

describe('copie vocale du talkie (#14678)', () => {
  it('une pièce talkie écrit une durée de 30 jours et le plafond non-reçu de 7 jours', async () => {
    const before = Date.now();
    const data = await sendAudio(audio('talkie-att', 'talkie'));
    const after = Date.now();

    expect(data.ephemeralDuration).toBe(THIRTY_DAYS_SECONDS);
    expect(data.expiresAt).toBeInstanceOf(Date);
    expect((data.expiresAt as Date).getTime()).toBeGreaterThanOrEqual(before + SEVEN_DAYS_MS);
    expect((data.expiresAt as Date).getTime()).toBeLessThanOrEqual(after + SEVEN_DAYS_MS);
  });

  it('seule la copie talkie d’un envoi ordinaire expire : vocal explicite, sans audioKind et transfert gardent leur durée', async () => {
    const talkie = await sendAudio(audio('talkie-att', 'talkie'));
    expect(talkie.ephemeralDuration).toBe(THIRTY_DAYS_SECONDS);

    const voice = await sendAudio(audio('voice-att', 'voice'));
    expect(voice.ephemeralDuration).toBeNull();
    expect(voice.expiresAt).toBeNull();

    const undeclared = await sendAudio(audio('undeclared-att'), { ephemeralDuration: 60 });
    expect(undeclared.ephemeralDuration).toBe(60);

    const forwarded = await sendAudio(audio('forwarded-att', 'talkie'), {
      forwardedFromId: SOURCE_ID,
      forwardImposes: null,
      ephemeralDuration: 60,
    });
    expect(forwarded.ephemeralDuration).toBe(60);
  });

  it('un envoi bout en bout ne force pas la rétention : la pièce en clair est refusée sans écriture', async () => {
    const { prisma, processor } = harness(E2EE, { 'talkie-att': audio('talkie-att', 'talkie') });

    await expect(processor.saveMessage({ ...send, ...sealed, attachmentIds: ['talkie-att'] })).rejects.toBeDefined();
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('une durée cliente sur une copie talkie est écrasée par la valeur configurée', async () => {
    const data = await sendAudio(audio('talkie-att', 'talkie'), { ephemeralDuration: 60 });

    expect(data.ephemeralDuration).toBe(THIRTY_DAYS_SECONDS);
  });

  it('la durée se règle par TALKIE_COPY_RETENTION_DAYS, sans changer de code', async () => {
    process.env[RETENTION_ENV] = '45';

    const data = await sendAudio(audio('talkie-att', 'talkie'));

    expect(data.ephemeralDuration).toBe(45 * DAY_SECONDS);
  });

  it('à la première réception, le décompte sert réception + 30 jours, pas envoi + 30 jours', async () => {
    const data = await sendAudio(audio('talkie-att', 'talkie'));

    const sentAt = new Date('2026-01-01T10:00:00.000Z');
    const receivedAt = new Date('2026-01-01T11:00:00.000Z');
    const expected = new Date('2026-01-31T11:00:00.000Z');
    const countdownPrisma = {
      message: {
        findMany: jest.fn<any>().mockResolvedValue([{
          id: MSG_ID,
          conversationId: CONV_ID,
          createdAt: sentAt,
          ephemeralDuration: data.ephemeralDuration,
          effectFlags: 0,
          isViewOnce: false,
          senderId: SENDER_ID,
          sender: { id: SENDER_ID, userId: SENDER_USER_ID },
        }]),
        updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      },
      messageStatusEntry: {
        updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
        findMany: jest.fn<any>().mockResolvedValue([{ ephemeralExpiresAt: expected }]),
      },
      participant: {
        findUnique: jest.fn<any>().mockResolvedValue({ id: RECIPIENT_PARTICIPANT, userId: RECIPIENT_USER }),
      },
    };

    const started = await startEphemeralCountdowns(countdownPrisma as any, {
      participantId: RECIPIENT_PARTICIPANT,
      conversationId: CONV_ID,
      messageIds: [MSG_ID],
      at: receivedAt,
    });

    expect(started).toHaveLength(1);
    expect(started[0]?.recipientExpiresAt).toEqual(expected);
    expect(started[0]?.recipientExpiresAt).not.toEqual(new Date('2026-01-31T10:00:00.000Z'));
  });
});
