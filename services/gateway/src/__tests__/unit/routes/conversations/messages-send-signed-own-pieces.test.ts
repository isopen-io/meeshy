/**
 * La réponse d'envoi signe les pièces de l'expéditeur pour son PARTICIPANT, comme
 * la liste : `MessagingService` y pose le COMPTE dans `senderId` et le participant
 * dans `senderParticipantId`. Signée pour le compte, l'adresse rend 404.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

import { registerSendMessageRoute } from '../../../../routes/conversations/messages-send';
import { checkReaderFileToken, readSigningKeys } from '../../../../services/attachments/readerFileSignature';

const SIGNING_KEY = Buffer.alloc(32, 5).toString('base64');
const KEYS = readSigningKeys({ ATTACHMENT_URL_SIGNING_KEY: SIGNING_KEY });
const CONV_ID = '507f1f77bcf86cd799439022';
const PARTICIPANT = '507f1f77bcf86cd799439099';
const ACCOUNT = '507f1f77bcf86cd799439011';
const SEALED = '2026/12/6987351d1bfc89fdaac7aa3a/49a295770bef21e4920ffe72eb50da35.webp';
const ORDINARY = { isViewOnce: false, isBlurred: false, effectFlags: 0, ephemeralDuration: null, expiresAt: null };
const piece = (id: string) => ({ id, mimeType: 'image/webp', fileUrl: SEALED, thumbnailUrl: SEALED, ...ORDINARY });

const sentRow = (author: { readonly senderId: string; readonly senderParticipantId?: string }) => ({
  id: '507f1f77bcf86cd799439088',
  conversationId: CONV_ID,
  ...author,
  content: '',
  isDuplicate: true,
  ...ORDINARY,
  attachments: [piece('507f1f77bcf86cd799439055')],
  replyTo: { id: '507f1f77bcf86cd799439077', conversationId: CONV_ID, content: '', messageType: 'image', ...ORDINARY, attachments: [piece('507f1f77bcf86cd799439066')] },
});

async function fakeAuth(request: FastifyRequest): Promise<void> {
  (request as unknown as { authContext: unknown }).authContext = { isAuthenticated: true, isAnonymous: true, participantId: PARTICIPANT };
}

async function buildApp(data: ReturnType<typeof sentRow>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  registerSendMessageRoute(
    app as never,
    { participant: { findFirst: jest.fn() }, conversation: { findUnique: jest.fn(), findFirst: jest.fn() } } as never,
    fakeAuth as never,
    () => ({ handleMessage: jest.fn(async () => ({ success: true, data })) }) as never,
    null as never
  );
  await app.ready();
  return app;
}

const readerOf = (url: unknown): string | null => {
  const match = typeof url === 'string' ? /^\/api\/v1\/attachments\/signed\/([^/]+)\/([^/]+)$/.exec(url) : null;
  if (!match) return null;
  const check = checkReaderFileToken({ token: match[1] as string, storageKey: decodeURIComponent(match[2] as string), keys: KEYS, now: new Date() });
  return check.kind === 'valid' ? check.readerParticipantId : null;
};

type Piece = { readonly fileUrl: unknown; readonly thumbnailUrl: unknown };
type Sent = { readonly attachments: readonly Piece[]; readonly replyTo: { readonly attachments: readonly Piece[] } };

describe('POST /conversations/:id/messages — les pièces signées pour le participant de l’expéditeur', () => {
  const previous = process.env.ATTACHMENT_URL_SIGNING_KEY;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    if (previous === undefined) delete process.env.ATTACHMENT_URL_SIGNING_KEY;
    else process.env.ATTACHMENT_URL_SIGNING_KEY = previous;
  });

  const sent = async (author: Parameters<typeof sentRow>[0]): Promise<Sent> => {
    process.env.ATTACHMENT_URL_SIGNING_KEY = SIGNING_KEY;
    app = await buildApp(sentRow(author));
    const res = await app.inject({ method: 'POST', url: `/conversations/${CONV_ID}/messages`, payload: { content: 'x' } });
    expect(res.statusCode).toBe(200);
    return (res.json() as { data: Sent }).data;
  };

  it('signe la pièce et la citation pour le participant quand senderId porte le compte', async () => {
    const data = await sent({ senderId: ACCOUNT, senderParticipantId: PARTICIPANT });
    expect(readerOf(data.attachments[0]?.fileUrl)).toBe(PARTICIPANT);
    expect(readerOf(data.attachments[0]?.thumbnailUrl)).toBe(PARTICIPANT);
    expect(readerOf(data.replyTo.attachments[0]?.fileUrl)).toBe(PARTICIPANT);
  });

  it('un invité, dont senderId est déjà le participant, garde son adresse', async () => {
    const data = await sent({ senderId: PARTICIPANT });
    expect(readerOf(data.attachments[0]?.fileUrl)).toBe(PARTICIPANT);
  });
});
