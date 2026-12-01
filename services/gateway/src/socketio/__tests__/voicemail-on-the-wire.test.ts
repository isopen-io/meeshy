/**
 * LE RATTACHEMENT D'UNE MESSAGERIE VOYAGE (#21180) : chaque pièce sert l'appel
 * qu'elle suit (`voicemailCallId`), sur le socket comme en REST, pour que le
 * client la pose sous le résumé de cet appel. `null` pour toute autre pièce.
 *
 * @jest-environment node
 */
import { describe, it, expect, afterAll } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { messageSchema } from '@meeshy/shared/types/api-schemas';
import { serializeAttachmentForSocket } from '../serializeAttachmentForSocket';
import { attachmentMediaSelect, attachmentSocketSelect } from '../../services/attachments/attachmentIncludes';

const CALL_ID = '65a1b2c3d4e5f60718293a4b';

const piece = (overrides: Record<string, unknown>) =>
  serializeAttachmentForSocket({
    id: 'att-1', messageId: 'msg-1', mimeType: 'audio/mp4', fileSize: 1, fileUrl: 'u.m4a',
    transcription: null, translations: null, createdAt: new Date('2026-12-01T10:00:00Z'), ...overrides,
  }) as unknown as Record<string, unknown>;

const apps: FastifyInstance[] = [];
afterAll(async () => { await Promise.all(apps.map((app) => app.close())); });

const serve = async (row: Record<string, unknown>) => {
  const app = Fastify({ logger: false });
  apps.push(app);
  app.get('/m', { schema: { response: { 200: messageSchema } } }, async () => row);
  await app.ready();
  return (await app.inject({ method: 'GET', url: '/m' })).json() as Record<string, any>;
};

describe('pièce socket — rattachement d’une messagerie', () => {
  it('sert l’appel que suit la messagerie', () => {
    expect(piece({ audioKind: 'voicemail', voicemailCallId: CALL_ID }).voicemailCallId).toBe(CALL_ID);
  });

  it('sert null pour toute autre pièce', () => {
    expect(piece({ audioKind: 'voice' }).voicemailCallId).toBeNull();
  });

  it('le charge dans les selects du fil, de la liste et de la synchro', () => {
    expect(attachmentMediaSelect).toMatchObject({ voicemailCallId: true });
    expect(attachmentSocketSelect).toMatchObject({ voicemailCallId: true });
  });
});

describe('GET d’un message — rattachement d’une messagerie', () => {
  it('passe la sérialisation réelle', async () => {
    const body = await serve({
      id: 'msg-1', conversationId: 'conv-1', senderId: 'p-1', content: '', originalLanguage: 'fr',
      messageType: 'audio', messageSource: 'user', isEdited: false, createdAt: '2026-12-01T10:00:00.000Z',
      attachments: [{ id: 'att-1', messageId: 'msg-1', mimeType: 'audio/mp4', fileUrl: 'v.m4a', audioKind: 'voicemail', voicemailCallId: CALL_ID }],
    });
    expect(body.attachments[0]).toMatchObject({ audioKind: 'voicemail', voicemailCallId: CALL_ID });
  });
});
