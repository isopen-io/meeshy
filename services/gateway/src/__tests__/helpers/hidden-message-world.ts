/**
 * #26215 — un monde à un lecteur et un message, pour demander à une porte ce qu'elle répond quand le message est caché,
 * inconnu ou ouvert. Les routes montées sont les vraies ; la base compte ses écritures.
 */
import { expect } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';

export const [CONV, USER, READER, AUTHOR, MESSAGE, POLL, PIECE] = ['01', '22', '55', '44', '61', '77', '88'].map((n) => `507f1f77bcf86cd7994391${n}`) as [string, string, string, string, string, string, string];
const AUTH = { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: USER, registeredUser: { id: USER, role: 'USER' } };
export const authenticate = async (request: FastifyRequest) => { (request as { authContext?: unknown }).authContext = AUTH; };

export type Row = Record<string, any>;
export const TEXT = 'le code du coffre est 4271';
export const WRITTEN_AT = new Date('2026-09-29T09:00:00.000Z');
const ARRIVED_AT = new Date('2026-10-10T00:00:00.000Z');
export const FLOORED = { permissions: { canViewHistory: false } };
const WRITES = ['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany'];

export const participant = (over: Row = {}): Row => ({
  id: READER, userId: USER, conversationId: CONV, isActive: true, bannedAt: null, role: 'member', joinedAt: ARRIVED_AT,
  shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, displayName: 'Zoé', user: { role: 'USER' }, ...over,
});
const conversation = { id: CONV, type: 'group', title: 'Équipe', encryptionMode: null, closedAt: null, isActive: true, defaultWriteRole: 'everyone', isAnnouncementChannel: false };
export const hidden = (over: Row = {}): Row => ({
  id: MESSAGE, conversationId: CONV, senderId: AUTHOR, content: TEXT, originalLanguage: 'fr', messageType: 'text', messageSource: 'user',
  isBlurred: false, isViewOnce: false, isEncrypted: false, encryptionMode: null, effectFlags: 0, ephemeralDuration: null, expiresAt: null,
  deletedAt: null, pinnedAt: null, pinnedBy: null, createdAt: WRITTEN_AT, metadata: null, attachments: [], reactions: [], viewOnceCount: 0, maxViewOnceCount: null,
  translations: { en: { text: 'the safe code is 4271', createdAt: WRITTEN_AT } }, sender: { id: AUTHOR, userId: 'u-author' }, ...over,
});

/** Une base où tout se lit vide, où toute écriture se compte, et où une seule participation et un seul message existent. */
export function database(world: { readonly reader: Row | null; readonly message: Row | null }) {
  const writes: string[] = [];
  const reader = world.reader && participant(world.reader);
  const message = world.message && { ...world.message, conversation: { ...conversation, participants: reader ? [reader] : [] } };
  const poll = { id: POLL, conversationId: CONV, messageId: MESSAGE, creatorParticipantId: AUTHOR, question: TEXT, options: [{ id: 'o1', text: 'Oui' }, { id: 'o2', text: 'Non' }], multipleChoice: false, anonymous: false, closesAt: null, closedAt: null };
  const piece = message && { id: PIECE, messageId: MESSAGE, message, uploadedBy: AUTHOR, mimeType: 'audio/mpeg', fileName: '4271.mp3', fileUrl: '/f', fileSize: 1, createdAt: WRITTEN_AT, isAnonymous: false, isViewOnce: false };
  const models: Row = {
    messageAttachment: { findFirst: async () => piece, findUnique: async () => piece },
    participant: { findFirst: async ({ where }: Row = {}) => (where?.id === AUTHOR ? null : reader), findUnique: async ({ where }: Row = {}) => (where?.id === AUTHOR ? null : reader), findMany: async () => (reader ? [reader] : []) },
    message: { findFirst: async () => message, findUnique: async () => message, findMany: async ({ where }: Row) => (message && (where?.id?.in ?? [MESSAGE]).includes(MESSAGE) ? [message] : []) },
    conversation: { findUnique: async () => conversation, findFirst: async () => conversation },
    poll: { findUnique: async () => (message ? poll : null) },
    messageStatusEntry: { findFirst: async () => (writes.includes('messageStatusEntry.updateMany') ? { id: 'e1', messageId: MESSAGE, conversationId: CONV, participantId: READER, ephemeralExpiresAt: WRITTEN_AT } : null) },
  };
  const model = (name: string) => new Proxy({}, {
    get: (_target, method: string) => models[name]?.[method] ?? (async () => {
      if (WRITES.includes(method)) { writes.push(`${name}.${method}`); return { id: MESSAGE, count: 1 }; }
      return method === 'findMany' || method === 'groupBy' ? [] : method === 'count' ? 0 : null;
    }),
  });
  const prisma: any = new Proxy({}, {
    get: (_target, name: string) => (name === '$transaction' ? async (work: any) => (typeof work === 'function' ? work(prisma) : Promise.all(work)) : name === 'then' ? undefined : model(name)),
  });
  return { prisma, writes };
}

export type Door = {
  readonly name: string;
  readonly register: (app: any, prisma: any) => unknown;
  readonly request: { readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; readonly url: string; readonly payload?: Row };
  readonly message?: Row;
};
export const at = `/conversations/${CONV}/messages/${MESSAGE}`;
export async function knock(door: Door, world: Parameters<typeof database>[0]) {
  const { prisma, writes } = database(world);
  const app: any = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma);
  app.decorate('socketIOHandler', null);
  await door.register(app, prisma);
  await app.ready();
  try {
    const { statusCode, body } = await app.inject(door.request);
    return { statusCode, body, writes };
  } finally {
    await app.close();
  }
}

export type World = Parameters<typeof database>[0];

/** Caché, il répond comme un inconnu et n'écrit rien ; ouvert, la porte répond autre chose. `rank` : le rang du lecteur. */
export async function expectHiddenAnswersAsUnknown(door: Door, rank: Row = {}): Promise<void> {
  const unknown = await knock(door, { reader: { ...FLOORED, ...rank }, message: null });
  const below = await knock(door, { reader: { ...FLOORED, ...rank }, message: hidden(door.message) });
  expect(below).toEqual(unknown);
  expect(below.writes).toEqual([]);
  expect(below.statusCode).not.toBe(500);
  expect(below.body).not.toMatch(/4271/);
  expect(await knock(door, { reader: rank, message: hidden(door.message) })).not.toEqual(unknown);
}
