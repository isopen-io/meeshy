/**
 * L'ORIGINE PASSE LA SÉRIALISATION RÉELLE (#21177, #21184).
 *
 * fast-json-stringify RETIRE toute clé que le schéma de réponse ne déclare
 * pas : un champ écrit et sélectionné mais absent du schéma n'atteint jamais
 * le client. Ce témoin passe par une route Fastify montée sur `messageSchema`.
 *
 * @jest-environment node
 */
import { describe, it, expect, afterAll } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { messageSchema } from '@meeshy/shared/types/api-schemas';

const apps: FastifyInstance[] = [];
afterAll(async () => { await Promise.all(apps.map((app) => app.close())); });

const serve = async (row: Record<string, unknown>) => {
  const app = Fastify({ logger: false });
  apps.push(app);
  app.get('/m', { schema: { response: { 200: messageSchema } } }, async () => row);
  await app.ready();
  return (await app.inject({ method: 'GET', url: '/m' })).json() as Record<string, any>;
};

const row = (overrides: Record<string, unknown>) => ({
  id: 'msg-1', conversationId: 'conv-1', senderId: 'p-1', content: 'Bonjour', originalLanguage: 'fr',
  messageType: 'text', messageSource: 'user', isEdited: false, createdAt: new Date('2026-11-30T10:00:00Z').toISOString(),
  ...overrides,
});

describe('GET d’un message — origine servie', () => {
  it('sert l’origine du texte, et l’origine, la nature et capturedInApp de chaque pièce', async () => {
    const body = await serve(row({
      origin: 'typed',
      attachments: [{ id: 'att-1', messageId: 'msg-1', mimeType: 'audio/mp4', fileUrl: 'v.m4a', origin: 'captured', audioKind: 'voice', capturedInApp: true }],
    }));
    expect(body.origin).toBe('typed');
    expect(body.attachments[0]).toMatchObject({ origin: 'captured', audioKind: 'voice', capturedInApp: true });
  });

  it('n’invente aucune origine pour un message ancien', async () => {
    const body = await serve(row({ attachments: [{ id: 'att-1', messageId: 'msg-1', mimeType: 'image/jpeg', fileUrl: 'p.jpg', capturedInApp: false }] }));
    expect(body.origin ?? null).toBeNull();
    expect(body.attachments[0].origin ?? null).toBeNull();
    expect(body.attachments[0].capturedInApp).toBe(false);
  });
});
