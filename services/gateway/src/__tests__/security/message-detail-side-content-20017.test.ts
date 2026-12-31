/**
 * #20017 — `GET /messages/:messageId` sert la transcription d'un vocal sous la loi des autres lectures, état par état.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { registerMessagesReadRoutes } from '../../routes/messages-reads';

const READER = '507f1f77bcf86cd799439011';
const MESSAGE = '507f1f77bcf86cd799439033';
const CONVERSATION = '507f1f77bcf86cd799439022';
const ME = 'cccccccccccccccccccccc01';
const AUTHOR = 'cccccccccccccccccccccc02';
const PIECE = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const TEXT = 'on se retrouve à la gare';
const TRANSCRIPTION = { text: TEXT, language: 'fr', segments: [{ text: TEXT, startMs: 0, endMs: 1_000 }] };
const TRACK = { type: 'audio', transcription: 'see you at the station', url: '/f/en.mp3', createdAt: '2026-12-01T09:00:00.000Z' };
const PLAIN = { isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null };
const MINUTE = 60_000;

type Row = Record<string, unknown>;
type State = { readonly message?: Row; readonly piece?: Row; readonly deadline?: Date; readonly opened?: boolean };

const flame = { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL, ephemeralDuration: 60, expiresAt: new Date(Date.now() + 7 * 24 * 60 * MINUTE) };

async function detail({ message, piece, deadline, opened }: State = {}) {
  const row: Row = {
    id: MESSAGE, conversationId: CONVERSATION, senderId: AUTHOR, content: '', originalLanguage: 'fr', messageType: 'audio', messageSource: 'user',
    createdAt: new Date(Date.now() - 10 * MINUTE), updatedAt: new Date(), deletedAt: null, expiresAt: null, ephemeralDuration: null, viewOnceBurnedAt: null,
    replyToId: null, validatedMentions: [], reactionSummary: {}, reactionCount: 0, translations: {}, metadata: null, encryptedContent: null, encryptionMetadata: null,
    sender: { id: AUTHOR, userId: null, type: 'anonymous', displayName: 'Camille', avatar: null, isOnline: false, user: null },
    ...PLAIN, ...message,
    conversation: { participants: [{ id: ME, userId: READER, conversationId: CONVERSATION, joinedAt: new Date(0), shareLinkId: null, permissions: null }] },
    attachments: [{
      id: PIECE, messageId: MESSAGE, fileName: 'memo.m4a', mimeType: 'audio/mp4', fileSize: 4096, fileUrl: '/uploads/memo.m4a', thumbnailUrl: null, createdAt: new Date(),
      transcription: TRANSCRIPTION, translations: { en: { ...TRACK, path: '/disque/en.mp3' } }, ...PLAIN, ...piece,
    }],
  };
  const known: Readonly<Record<string, () => unknown>> = {
    'message.findFirst': () => row,
    'message.findUnique': () => row,
    'messageStatusEntry.findFirst': () => (deadline ? { ephemeralExpiresAt: deadline } : null),
    'messageStatusEntry.findMany': () => (opened ? [{ messageId: MESSAGE, participantId: ME }] : []),
    'participant.findMany': () => [{ id: ME }, { id: AUTHOR }],
    'participant.count': () => 2,
  };
  const prisma = new Proxy({}, {
    get: (_target, table: string) => new Proxy({}, {
      get: (_model, method: string) => async () => (known[`${table}.${method}`] ?? (() => (method === 'findMany' ? [] : null)))(),
    }),
  });
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const requiredAuth = async (request: FastifyRequest) => {
    Object.assign(request, { authContext: { isAuthenticated: true, isAnonymous: false, type: 'registered', userId: READER, registeredUser: { id: READER, role: 'USER' } } });
  };
  registerMessagesReadRoutes(app, { prisma, requiredAuth, readerAuth: requiredAuth } as never);
  const response = await app.inject({ method: 'GET', url: `/messages/${MESSAGE}` });
  await app.close();
  const pieces = response.json().data?.attachments as readonly Row[] | undefined;
  return { status: response.statusCode, pieces, text: response.body };
}

const key = process.env.ATTACHMENT_URL_SIGNING_KEY;
beforeAll(() => { process.env.ATTACHMENT_URL_SIGNING_KEY = Buffer.alloc(32, 4).toString('base64'); });
afterAll(() => {
  if (key === undefined) delete process.env.ATTACHMENT_URL_SIGNING_KEY;
  else process.env.ATTACHMENT_URL_SIGNING_KEY = key;
});

describe('GET /messages/:messageId, la transcription d’un vocal', () => {
  it.each<[string, Row]>([
    ['sans chiffrement', {}],
    ['en server', { encryptionMode: 'server' }],
    ['en hybrid', { encryptionMode: 'hybrid' }],
  ])('un message ordinaire %s la sert entière, avec ses pistes', async (_name, message) => {
    const { status, pieces, text } = await detail({ message });
    expect(status).toBe(200);
    expect(pieces).toMatchObject([{ id: PIECE, transcription: TRANSCRIPTION, translations: { en: TRACK } }]);
    expect(pieces?.[0]).not.toHaveProperty('alt');
    expect(text).not.toContain('/disque/');
  });

  it.each<[string, State]>([
    ['une vue unique pas encore ouverte', { message: { isViewOnce: true } }],
    ['une vue unique lue par son auteur', { message: { isViewOnce: true, senderId: ME } }],
    ['un message flouté', { message: { isBlurred: true } }],
    ['un éphémère pas encore échu', { message: flame, deadline: new Date(Date.now() + MINUTE) }],
    ['un éphémère lu par son auteur', { message: { ...flame, senderId: ME }, deadline: new Date(Date.now() + MINUTE) }],
    ['une pièce floutée', { piece: { isBlurred: true } }],
    ['un message chiffré de bout en bout', { message: { isEncrypted: true, encryptionMode: 'e2ee' } }],
    ['une vue unique en server', { message: { isViewOnce: true, encryptionMode: 'server' } }],
  ])('%s garde sa pièce, sans transcription', async (_name, state) => {
    const { status, pieces, text } = await detail(state);
    expect(status).toBe(200);
    expect(pieces).toMatchObject([{ id: PIECE, transcription: null }]);
    expect(text).not.toContain(TEXT);
  });

  it.each<[string, State]>([
    ['une vue unique déjà ouverte', { message: { isViewOnce: true }, opened: true }],
    ['un éphémère échu, dans sa grâce', { message: flame, deadline: new Date(Date.now() - MINUTE) }],
  ])('%s ne sert plus de pièce', async (_name, state) => {
    const { status, pieces, text } = await detail(state);
    expect(status).toBe(200);
    expect(pieces).toEqual([]);
    expect(text).not.toContain(TEXT);
  });

  it('un éphémère échu depuis longtemps n’existe plus', async () => {
    expect((await detail({ message: flame, deadline: new Date(Date.now() - 120 * MINUTE) })).status).toBe(404);
  });
});
