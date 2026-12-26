/**
 * LA VOIX D'UN VOCAL TRANSFÉRÉ EST CELLE DE SON AUTEUR (#26323) : l'accord de clonage, le profil vocal et les réglages
 * se lisent chez la personne qui a parlé, jamais chez celle qui transfère. Auteur introuvable : pas de clone.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { EventEmitter } from 'events';

type MockFn = jest.Mock<any>;

const mockZmqClient = Object.assign(new EventEmitter(), {
  sendTranslationRequest: jest.fn() as MockFn,
  sendAudioProcessRequest: jest.fn() as MockFn,
  sendTranscriptionOnlyRequest: jest.fn() as MockFn,
  healthCheck: jest.fn() as MockFn,
  close: jest.fn() as MockFn,
  testReception: jest.fn() as MockFn,
});

jest.mock('../../../services/ZmqSingleton', () => ({
  ZMQSingleton: { getInstance: jest.fn(async () => mockZmqClient) },
}));
jest.mock('../../../services/posts/PostAudioService', () => ({
  PostAudioService: { shared: { handleAudioTranslationsReady: jest.fn() } },
}));
jest.mock('../../../services/MultiLevelJobMappingCache', () => ({
  MultiLevelJobMappingCache: jest.fn().mockImplementation(() => ({ getAndDeleteJobMapping: jest.fn() })),
}));

import { MessageTranslationService } from '../../../services/message-translation/MessageTranslationService';

const CONSENTED = new Date('2026-01-01T00:00:00.000Z');
const AUTHOR = 'u-author';
const FORWARDER = 'u-forwarder';

type Piece = { forwardedFromAttachmentId: string | null; sender: string };
const participants: Record<string, string | null> = { 'p-author': AUTHOR, 'p-forwarder': FORWARDER, 'p-guest': null };
const ORIGINAL: Piece = { forwardedFromAttachmentId: null, sender: 'p-author' };
const FORWARDED: Piece = { forwardedFromAttachmentId: 'att-original', sender: 'p-forwarder' };

async function dispatch(options: {
  cloning: readonly string[];
  pieces: Record<string, Piece>;
  attachmentId?: string;
  failing?: boolean;
}) {
  const voiceModel = jest.fn(async ({ where }: any) => ({
    userId: where.userId, profileId: `profile-${where.userId}`, embedding: Buffer.from('e'), qualityScore: 1, version: 1, audioCount: 1, totalDurationMs: 1,
  }));
  const prisma = {
    conversation: { findUnique: jest.fn(async () => ({ autoTranslateEnabled: true })) },
    participant: {
      findMany: jest.fn(async () => []),
      findUnique: jest.fn(async ({ where }: any) => (where.id in participants ? { userId: participants[where.id] } : null)),
    },
    user: {
      findUnique: jest.fn(async ({ where }: any) => ({
        systemLanguage: 'en', dataProcessingConsentAt: CONSENTED, analyticsConsentAt: null, voiceDataConsentAt: CONSENTED,
        voiceProfileConsentAt: CONSENTED, voiceCloningEnabledAt: options.cloning.includes(where.id) ? CONSENTED : null, birthDate: null,
      })),
    },
    userVoiceModel: { findUnique: voiceModel },
    userPreferences: { findUnique: jest.fn(async () => null) },
    messageAttachment: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (options.failing) throw new Error('base');
        const piece = options.pieces[where.id];
        return piece ? { forwardedFromAttachmentId: piece.forwardedFromAttachmentId, message: { senderId: piece.sender } } : null;
      }),
    },
  };
  mockZmqClient.removeAllListeners();
  mockZmqClient.sendAudioProcessRequest.mockReset().mockResolvedValue('task-1');
  const service = new MessageTranslationService(prisma as never);
  await service.initialize();
  await service.processAudioAttachment({
    messageId: 'm', attachmentId: options.attachmentId ?? 'att-copy', conversationId: 'c', senderId: options.attachmentId === 'att-original' ? AUTHOR : FORWARDER,
    audioUrl: '/a', audioPath: '/a', audioDurationMs: 1, targetLanguages: ['fr'],
  });
  return { ...(mockZmqClient.sendAudioProcessRequest.mock.calls[0]?.[0] as Record<string, any>), reads: voiceModel.mock.calls.map(([query]: any[]) => query) };
}

describe('processAudioAttachment — à qui est la voix (#26323)', () => {
  it('un vocal direct suit l’accord de la personne qui l’envoie', async () => {
    const pieces = { 'att-original': ORIGINAL };
    expect(await dispatch({ cloning: [AUTHOR], pieces, attachmentId: 'att-original' })).toMatchObject({ generateVoiceClone: true, originalSenderId: AUTHOR });
    expect(await dispatch({ cloning: [], pieces, attachmentId: 'att-original' })).toMatchObject({ generateVoiceClone: false });
  });

  it('un vocal transféré ne se clone pas sur le seul accord de la personne qui transfère', async () => {
    const sent = await dispatch({ cloning: [FORWARDER], pieces: { 'att-original': ORIGINAL, 'att-copy': FORWARDED } });
    expect(sent.generateVoiceClone).toBe(false);
    expect(sent.existingVoiceProfile).toBeUndefined();
  });

  it('un vocal transféré se clone sur l’accord de son auteur, avec le profil de l’auteur', async () => {
    const sent = await dispatch({ cloning: [AUTHOR], pieces: { 'att-original': ORIGINAL, 'att-copy': FORWARDED } });
    expect(sent).toMatchObject({ generateVoiceClone: true, senderId: FORWARDER, originalSenderId: AUTHOR });
    expect(sent.existingVoiceProfile.userId).toBe(AUTHOR);
  });

  it('ne lit du profil vocal que ce qui part au translator, et rien quand aucune voix ne se clone (#26467)', async () => {
    const pieces = { 'att-original': ORIGINAL };
    const cloned = await dispatch({ cloning: [AUTHOR], pieces, attachmentId: 'att-original' });
    expect(cloned.reads).toEqual([{ where: { userId: AUTHOR }, select: { userId: true, profileId: true, embedding: true, qualityScore: true } }]);
    expect(Object.keys(cloned.existingVoiceProfile).sort()).toEqual(['embedding', 'profileId', 'qualityScore', 'userId']);
    expect((await dispatch({ cloning: [], pieces, attachmentId: 'att-original' })).reads).toEqual([]);
  });

  it('remonte plusieurs transferts jusqu’à l’auteur', async () => {
    const pieces = { 'att-original': ORIGINAL, 'att-mid': FORWARDED, 'att-copy': { forwardedFromAttachmentId: 'att-mid', sender: 'p-forwarder' } };
    expect(await dispatch({ cloning: [FORWARDER], pieces })).toMatchObject({ generateVoiceClone: false });
    expect(await dispatch({ cloning: [AUTHOR], pieces })).toMatchObject({ generateVoiceClone: true, originalSenderId: AUTHOR });
  });

  it.each<[string, Parameters<typeof dispatch>[0]]>([
    ['un original supprimé', { cloning: [FORWARDER, AUTHOR], pieces: { 'att-copy': FORWARDED } }],
    ['un auteur sans compte', { cloning: [FORWARDER], pieces: { 'att-original': { ...ORIGINAL, sender: 'p-guest' }, 'att-copy': FORWARDED } }],
    ['une chaîne sans fin', { cloning: [FORWARDER], pieces: { 'att-copy': { forwardedFromAttachmentId: 'att-copy', sender: 'p-forwarder' } } }],
    ['une base en panne', { cloning: [FORWARDER, AUTHOR], pieces: {}, failing: true }],
  ])('%s : le vocal se traite, sans aucun clone', async (_name, options) => {
    const sent = await dispatch(options);
    expect(sent.generateVoiceClone).toBe(false);
    expect(sent.existingVoiceProfile).toBeUndefined();
  });
});
