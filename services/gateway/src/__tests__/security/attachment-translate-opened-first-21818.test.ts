/**
 * `/attachments/:id/translate` et `/attachments/:id/transcribe` : une pièce protégée s'ouvre d'abord (#21818).
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import Fastify from 'fastify';

jest.mock('../../services/attachments/attachmentReadVerdict', () => ({
  resolveAttachmentReadVerdict: async () => 'allow',
  denyAttachmentRead: jest.fn(),
}));
jest.mock('../../services/ConsentValidationService', () => ({
  ConsentValidationService: jest.fn().mockImplementation(() => ({
    getConsentStatus: async () => ({ canTranscribeAudio: true, canTranslateAudio: true }),
  })),
}));

import { registerTranslationRoutes } from '../../routes/attachments/translation';

const PLAIN = { isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null };
const READER = { id: 'p1', userId: 'u1' };

async function ask(action: string, carrier: object, listened: boolean, payload: object = {}) {
  const reached = jest.fn();
  const options: unknown[] = [];
  const service = {
    translate: async (_userId: string, _id: string, asked: unknown) => { reached(); options.push(asked); return { success: true, data: { status: 'processing' } }; },
    getAttachmentWithTranscription: async () => { reached(); return { attachment: { id: 'a' }, transcription: null, translatedAudios: [] }; },
    transcribeAttachment: async () => ({ taskId: 't', attachment: { id: 'a' } }),
  };
  const message = { ...PLAIN, id: 'm', conversationId: 'c', senderId: 'p2', expiresAt: null, deletedAt: null, conversation: { encryptionMode: null }, ...carrier };
  const prisma = {
    messageAttachment: { findUnique: async () => ({ ...PLAIN, id: 'a', messageId: 'm', mimeType: 'audio/mp4', message }) },
    message: { findUnique: async () => message },
    participant: { findFirst: async () => READER, findMany: async () => [READER] },
    messageStatusEntry: { findFirst: async () => null, findMany: async () => [] },
    attachmentStatusEntry: { findMany: async () => (listened ? [{ participantId: READER.id }] : []) },
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('translationService', service as never);
  await registerTranslationRoutes(app, async (request: any) => {
    request.authContext = { isAuthenticated: true, isAnonymous: false, userId: READER.userId };
  }, prisma as never, service as never);
  const response = await app.inject({ method: 'POST', url: `/attachments/a/${action}`, payload: { targetLanguages: ['en'], ...payload } });
  await app.close();
  return { status: response.statusCode, code: response.json().code, reached: reached.mock.calls.length, options };
}

describe.each([
  ['translate', 'PROTECTED_NOT_TRANSLATABLE'],
  ['transcribe', 'PROTECTED_NOT_TRANSCRIBABLE'],
])('POST /attachments/:id/%s', (action, code) => {
  it('une pièce ordinaire part au service', async () => {
    await expect(ask(action, {}, false)).resolves.toMatchObject({ status: 200, reached: 1 });
  });

  it.each([
    ['en vue unique', { isViewOnce: true }],
    ['floutée', { isBlurred: true }],
    ['éphémère', { expiresAt: new Date(Date.now() + 60_000) }],
  ])('une pièce %s pas encore ouverte est refusée, sans rien demander', async (_name, carrier) => {
    await expect(ask(action, carrier, false)).resolves.toEqual({ status: 403, code, reached: 0, options: [] });
  });

  it('une pièce floutée que ce lecteur a écoutée part au service', async () => {
    await expect(ask(action, { isBlurred: true }, true)).resolves.toMatchObject({ status: 200, reached: 1 });
  });
});

describe('POST /attachments/:id/translate, en tâche asynchrone', () => {
  it('reste asynchrone pour une pièce ordinaire', async () => {
    const { options } = await ask('translate', {}, false, { async: true });
    expect(options).toEqual([expect.objectContaining({ async: true })]);
  });

  it('se fait dans la réponse pour une pièce protégée : rien ne reste chez le traducteur', async () => {
    const { options } = await ask('translate', { isBlurred: true }, true, { async: true });
    expect(options).toEqual([expect.objectContaining({ async: false })]);
  });
});
