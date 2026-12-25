/**
 * #26467 — une conversation qui a coupé la traduction automatique : son vocal est
 * transcrit, jamais traduit, et la liste de ses langues reste vide ensuite.
 *
 * Le traducteur lit une liste de langues VIDE comme « non fournie » et choisit
 * l'anglais (`audio_message_pipeline.py`, étape 2). « Aucune langue » se dit donc par
 * la demande de transcription seule, jamais par une liste vide.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { EventEmitter } from 'events';

class FakeZmqClient extends EventEmitter {
  sendAudioProcessRequest = jest.fn<(request: Record<string, unknown>) => Promise<string>>(async () => 'task-audio');
  sendTranscriptionOnlyRequest = jest.fn<(request: Record<string, unknown>) => Promise<string>>(async () => 'task-text');
}
const zmq = new FakeZmqClient();
jest.mock('../../../services/ZmqSingleton', () => ({ ZMQSingleton: { getInstance: jest.fn(async () => zmq) } }));

import { ConversationLanguages } from '../../../services/message-translation/ConversationLanguages';
import { MessageTranslationService } from '../../../services/message-translation/MessageTranslationService';

const spanishReader = {
  id: 'p', displayName: 'Ana', type: 'user', language: null,
  user: { id: 'u', username: 'ana', systemLanguage: 'es', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null },
};
const consents = { dataProcessingConsentAt: new Date(), voiceDataConsentAt: new Date(), voiceProfileConsentAt: null, voiceCloningEnabledAt: null, birthDate: null };

const start = async (world: { autoTranslateEnabled?: boolean; readers?: object[]; audioPreferences?: object }) => {
  const prisma = {
    conversation: { findUnique: jest.fn(async () => ({ autoTranslateEnabled: world.autoTranslateEnabled ?? true })) },
    participant: { findMany: jest.fn(async () => world.readers ?? [spanishReader]), findUnique: jest.fn(async () => null) },
    user: { findUnique: jest.fn(async () => ({ systemLanguage: 'fr', ...consents })) },
    userPreferences: { findUnique: jest.fn(async () => ({ audio: world.audioPreferences ?? {}, application: {} })) },
    messageAttachment: { findUnique: jest.fn(async () => ({ forwardedFromAttachmentId: null, message: { senderId: 'p' } })) },
    userVoiceModel: { findUnique: jest.fn(async () => null) },
  };
  const service = new MessageTranslationService(prisma as never);
  await service.initialize();
  return service;
};

const recording = { messageId: 'msg', attachmentId: 'att', conversationId: 'conv', senderId: 'u', audioUrl: '', audioPath: '/uploads/a.m4a', audioDurationMs: 1000 };
const languagesOf = (service: MessageTranslationService): Promise<string[]> =>
  (service as unknown as { _extractConversationLanguages(id: string): Promise<string[]> })._extractConversationLanguages('conv');

describe('un vocal dans une conversation sans traduction automatique', () => {
  beforeEach(() => jest.clearAllMocks());

  it('est transcrit seulement : aucune traduction, aucune synthèse', async () => {
    const service = await start({ autoTranslateEnabled: false });

    const taskId = await service.processAudioAttachment({ ...recording, atRest: true });

    expect(taskId).toBe('task-text');
    expect(zmq.sendAudioProcessRequest).not.toHaveBeenCalled();
    expect(zmq.sendTranscriptionOnlyRequest).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: 'msg', attachmentId: 'att', audioPath: '/uploads/a.m4a', atRest: true }),
    );
  });

  it('garde la transcription faite par le téléphone', async () => {
    const service = await start({ autoTranslateEnabled: false });
    const mobileTranscription = { text: 'Hola', language: 'es', confidence: 0.9, source: 'mobile' };

    await service.processAudioAttachment({ ...recording, mobileTranscription });

    expect(zmq.sendTranscriptionOnlyRequest).toHaveBeenCalledWith(expect.objectContaining({ mobileTranscription }));
  });

  it('ne fait pas traduire les textes qui suivent', async () => {
    const service = await start({ autoTranslateEnabled: false });
    expect(await languagesOf(service)).toEqual([]);

    await service.processAudioAttachment(recording);

    expect(await languagesOf(service)).toEqual([]);
  });

  it('se traduit quand quelqu un le demande', async () => {
    const service = await start({ autoTranslateEnabled: false });

    await service.processAudioAttachment({ ...recording, targetLanguages: ['de-DE'] });

    expect(zmq.sendAudioProcessRequest).toHaveBeenCalledWith(expect.objectContaining({ targetLanguages: ['de'] }));
  });
});

describe('un vocal dans une conversation qui traduit', () => {
  beforeEach(() => jest.clearAllMocks());

  it('part vers les langues de ses lecteurs', async () => {
    const service = await start({});

    await service.processAudioAttachment(recording);

    expect(zmq.sendAudioProcessRequest).toHaveBeenCalledWith(expect.objectContaining({ targetLanguages: ['es'] }));
  });

  it('part en anglais et en français quand aucune langue n est connue, sans marquer la conversation', async () => {
    const service = await start({ readers: [] });

    await service.processAudioAttachment(recording);

    expect(zmq.sendAudioProcessRequest).toHaveBeenCalledWith(expect.objectContaining({ targetLanguages: ['en', 'fr'] }));
    expect(await languagesOf(service)).toEqual([]);
  });

  it('est transcrit seulement quand son auteur refuse les voix traduites', async () => {
    const service = await start({ audioPreferences: { ttsEnabled: false } });

    await service.processAudioAttachment(recording);

    expect(zmq.sendAudioProcessRequest).not.toHaveBeenCalled();
    expect(zmq.sendTranscriptionOnlyRequest).toHaveBeenCalledTimes(1);
  });
});

it('la liste des langues rendue appartient à l appelant : la modifier ne change pas la suivante', async () => {
  const prisma = {
    conversation: { findUnique: async () => ({ autoTranslateEnabled: true }) },
    participant: { findMany: async () => [spanishReader] },
  };
  const languages = new ConversationLanguages(prisma as never);

  (await languages.of('conv')).push('en');
  (await languages.of('conv')).push('fr');

  expect(await languages.of('conv')).toEqual(['es']);
  languages.dispose();
});
