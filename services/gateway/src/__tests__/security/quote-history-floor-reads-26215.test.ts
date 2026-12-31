/**
 * #26215 — les portes de LECTURE : liste, recherche, fil, lien de partage, réponse d'envoi. Le message cité est écrit
 * avant le plancher d'historique du lecteur : la réponse sort, sans sa citation. Routes réelles, base simulée.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';

jest.mock('../../utils/conversation-id-cache', () => ({ resolveConversationId: jest.fn(async (_p: unknown, id: string) => id) }));
jest.mock('../../routes/conversations/utils/access-control', () => ({
  ...(jest.requireActual('../../routes/conversations/utils/access-control') as Record<string, unknown>),
  canAccessConversation: jest.fn(async () => true),
}));
jest.mock('../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: jest.fn(async () => new Map()) }),
}));
jest.mock('../../routes/links/utils/link-helpers', () => ({
  createLegacyHybridRequest: jest.fn(() => ({
    isAuthenticated: false, isAnonymous: true, user: null,
    anonymousParticipant: { id: '507f1f77bcf86cd799439155', shareLinkId: '507f1f77bcf86cd799439188' },
  })),
}));

import { designating } from '../helpers/translated-candidates';
import { registerMessagesRoutes } from '../../routes/conversations/messages';
import { registerSendMessageRoute } from '../../routes/conversations/messages-send';
import { registerThreadsRoutes } from '../../routes/conversations/threads';
import { MessageProcessor } from '../../services/messaging/MessageProcessor';
import { MessagingService } from '../../services/messaging/MessagingService';
import { registerMessagesRetrievalRoutes } from '../../routes/links/messages-retrieval';
import { registerMessagesReadRoutes } from '../../routes/messages-reads';
import { registerMessagePinRoutes } from '../../routes/conversations/messages-pin';
import { resetParticipantLookupCache } from '../../utils/participant-lookup-cache';
import { withoutQuotesBelowFloor } from '../../services/messaging/quoteHistoryFloor';

const [CONV, USER, READER, AUTHOR, CITED, REPLY, LINK] = ['01', '22', '55', '44', '61', '62', '88'].map((n) => `507f1f77bcf86cd7994391${n}`) as [string, string, string, string, string, string, string];
const TEXT = 'le code du coffre est 4271';
const CITED_AT = new Date('2026-09-29T09:00:00.000Z');
const JOINED = new Date('2026-10-10T00:00:00.000Z');
type Row = Record<string, any>;

const row = (id: string, over: Row = {}): Row => ({
  id, conversationId: CONV, senderId: AUTHOR, content: 'je réponds', originalLanguage: 'fr', messageType: 'text', messageSource: 'user',
  isEdited: false, isBlurred: false, isViewOnce: false, isEncrypted: false, effectFlags: 0, ephemeralDuration: null, expiresAt: null,
  deletedAt: null, createdAt: new Date('2026-10-20T00:00:00.000Z'), updatedAt: new Date('2026-10-20T00:00:00.000Z'), translations: null,
  metadata: null, attachments: [], reactions: [], validatedMentions: [], sender: { id: AUTHOR, userId: 'u-author', displayName: 'Ada', user: null },
  replyToId: null, replyTo: null, _count: { reactions: 0 }, ...over,
});
const cited = row(CITED, { content: TEXT, createdAt: CITED_AT });
const reply = row(REPLY, { replyToId: CITED, replyTo: cited });

const FLOORED = { permissions: { canViewHistory: false } };

/** Comme la base : la ligne citée ne vient que si la lecture la demande. */
const withRequestedQuote = (select?: Row): Row => {
  const { replyTo, ...columns } = reply;
  return select && !select.replyTo ? columns : { ...columns, replyTo };
};

const database = (join: Row): any => {
  const reader = { id: READER, userId: USER, conversationId: CONV, isActive: true, bannedAt: null, role: 'member', joinedAt: JOINED, shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: { role: 'USER' }, ...join };
  const none = jest.fn(async () => []);
  return {
    participant: { findFirst: jest.fn(async () => reader), findUnique: jest.fn(async () => reader), findMany: none },
    message: {
      findFirst: jest.fn(async ({ select }: Row) => withRequestedQuote(select)), findUnique: jest.fn(async () => cited), count: jest.fn(async () => 1),
      aggregateRaw: jest.fn(designating(() => [reply])),
      findMany: jest.fn(async ({ where, select }: Row) => {
        if (where?.id?.in) return [cited].filter(({ id }) => where.id.in.includes(id));
        return where?.NOT || where?.replyToId ? [] : [withRequestedQuote(select)];
      }),
    },
    conversationShareLink: {
      findUnique: jest.fn(async () => ({ id: LINK, conversationId: CONV, allowViewHistory: false, conversation: { id: CONV, title: 'T', type: 'group' } })),
      findFirst: jest.fn(async () => null), findMany: none,
    },
    conversation: { findUnique: jest.fn(async () => null), findFirst: jest.fn(async () => null) },
    user: { findFirst: jest.fn(async () => ({ systemLanguage: 'fr' })), findMany: none },
    userConversationPreferences: { findFirst: jest.fn(async () => null) },
    userMessageDeletion: { findMany: none, findFirst: jest.fn(async () => null) },
    messageStatusEntry: { findMany: none }, reaction: { findMany: none }, attachmentStatusEntry: { findMany: none },
    messageAttachment: { findMany: none }, messageViewOnceView: { findMany: none },
  };
};

const auth = async (request: FastifyRequest): Promise<void> => {
  Object.assign(request, { authContext: { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: USER, registeredUser: { id: USER, role: 'USER' } } });
};

type Door = { readonly name: string; readonly url: string; readonly register: (app: any, prisma: any) => unknown; readonly text: boolean; readonly post?: true };
const DOORS: readonly Door[] = [
  { name: 'GET …/messages', url: `/conversations/${CONV}/messages`, text: true, register: (app, prisma) => registerMessagesRoutes(app, prisma, {} as never, auth, auth) },
  { name: 'GET …/messages/search', url: `/conversations/${CONV}/messages/search?q=réponds`, text: false, register: (app, prisma) => registerMessagesRoutes(app, prisma, {} as never, auth, auth) },
  { name: 'GET …/threads/:id', url: `/conversations/${CONV}/threads/${REPLY}`, text: true, register: (app, prisma) => registerThreadsRoutes(app, prisma, auth) },
  { name: 'GET /links/:id/messages', url: `/links/${LINK}/messages`, text: true, register: (app) => registerMessagesRetrievalRoutes(app) },
  { name: 'GET …/pinned-messages', url: `/conversations/${CONV}/pinned-messages`, text: false, register: (app, prisma) => registerMessagePinRoutes(app, prisma, auth as never, auth as never) },
  {
    name: 'GET /messages/:id', url: `/messages/${REPLY}`, text: false,
    register: (app, prisma) => {
      const { findFirst } = prisma.message;
      prisma.message.findFirst = jest.fn(async (args: Row) => (args?.select?.conversation ? { ...(await findFirst(args)), conversation: { participants: [await prisma.participant.findFirst()] } } : findFirst(args)));
      return registerMessagesReadRoutes(app, { prisma, requiredAuth: auth, readerAuth: auth } as never);
    },
  },
  {
    name: 'POST …/messages, la réponse d’envoi', url: `/conversations/${CONV}/messages`, text: true, post: true,
    register: (app, prisma) => registerSendMessageRoute(app, prisma, auth as never, () => ({ handleMessage: async () => ({ success: true, data: { ...reply, isDuplicate: true } }) }) as never, null as never),
  },
];

async function served(door: Door, prisma: any): Promise<string> {
  const body = await servedBody(door, prisma);
  expect(body).toContain('je réponds');
  return body;
}

async function servedBody(door: Door, prisma: any): Promise<string> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma);
  app.decorate('socketIOHandler', { getManager: () => null } as never);
  await door.register(app, prisma);
  await app.ready();
  try {
    const res = await app.inject(door.post ? { method: 'POST', url: door.url, payload: { content: 'je réponds' } } : { method: 'GET', url: door.url });
    expect([200, 201, 404]).toContain(res.statusCode);
    return res.body;
  } finally {
    await app.close();
  }
}

describe('une réponse ne cite que ce que le plancher du lecteur lui ouvre (#26215)', () => {
  describe.each(DOORS)('$name', (door) => {
    it('cité avant le plancher : ni texte, ni identifiant', async () => {
      expect(await served(door, database(FLOORED))).not.toMatch(new RegExp(`4271|${CITED}`));
    });

    it('octroi daté d’avant le cité : la citation sort', async () => {
      const body = await served(door, database({ historyVisibleFrom: new Date('2026-09-01T00:00:00.000Z') }));
      expect(body.includes('4271')).toBe(door.text);
      expect(body).toContain(CITED);
    });
  });

  // GET /messages/:id n'applique pas encore l'héritage d'échéance (#16582).
  it.each(DOORS.filter(({ post, url }) => !post && url !== `/messages/${REPLY}`).map((door) => [door.name, door] as const))('%s : le cité est avant le plancher ET échu pour le lecteur, sa réponse meurt encore avec lui', async (_name, door) => {
    const flame = { ephemeralDuration: 60, effectFlags: 1, expiresAt: new Date('2026-10-30T00:00:00.000Z') };
    Object.assign(cited, flame);
    try {
      const prisma = database(FLOORED);
      prisma.messageStatusEntry.findMany = jest.fn(async ({ where }: Row) => (where?.messageId?.in?.includes(CITED)
        ? [{ messageId: CITED, participantId: READER, ephemeralExpiresAt: new Date('2026-10-21T00:00:00.000Z') }]
        : []));
      expect(await servedBody(door, prisma)).not.toMatch(/4271|je réponds/);
    } finally {
      Object.assign(cited, { ephemeralDuration: null, effectFlags: 0, expiresAt: null });
    }
  });

  it.each(DOORS.filter(({ post }) => !post).map((door) => [door.name, door.text ? 0 : 1, door] as const))('%s : lecture de date en plus par page = %i sous plancher, aucune sans plancher', async (_name, extra, door) => {
    const dateReads = async (join: Row): Promise<number> => {
      const prisma = database(join);
      await served(door, prisma);
      return prisma.message.findMany.mock.calls.filter(([{ where, select }]: [Row]) => where?.id?.in && Object.keys(select ?? {}).join() === 'id,createdAt').length;
    };
    expect(await dateReads(FLOORED)).toBe(extra);
    expect(await dateReads({})).toBe(0);
  });

  const protections: readonly (readonly [string, Row])[] = [['vue unique', { isViewOnce: true }], ['flouté', { isBlurred: true }], ['flouté par son seul bit', { effectFlags: 2 }], ['chiffré', { isEncrypted: true }]];
  it.each(DOORS.filter(({ text }) => text).flatMap((door) => protections.map(([kind, protection]) => [door.name, kind, protection, door] as const)))('#26209 — %s : un cité %s ne donne ni sa métadonnée ni son lieu', async (_name, _kind, protection, door) => {
    Object.assign(cited, { metadata: { location: { latitude: 45.5, longitude: 9.2, name: 'Piazza cachée' } } }, protection);
    try {
      const body = await served(door, database({}));
      expect(body).toContain(CITED);
      expect(body).not.toMatch(/Piazza|45\.5|4271/);
    } finally {
      Object.assign(cited, { metadata: null, isViewOnce: false, isBlurred: false, isEncrypted: false, effectFlags: 0 });
    }
  });

  it.each(DOORS.map((door) => [door.name, door] as const))('%s : ni la pièce nommée d’une citation retirée, ni ce que le cité citait lui-même', async (_name, door) => {
    const named = (attachmentId: string) => ({ attachmentReplyTo: { attachmentId, kind: 'image' } });
    Object.assign(reply, { metadata: named('hidden-piece') });
    Object.assign(cited, { metadata: named('older-piece'), replyToId: LINK });
    try {
      expect(await served(door, database(FLOORED))).not.toMatch(/hidden-piece|older-piece/);
      expect(await served(door, database({}))).not.toMatch(/older-piece/);
    } finally {
      Object.assign(reply, { metadata: null });
      Object.assign(cited, { metadata: null, replyToId: null });
    }
  });

  it('réponse d’envoi : plancher illisible, la réponse sort sans citation', async () => {
    const prisma = database({ shareLinkId: LINK });
    prisma.conversationShareLink.findUnique = jest.fn(async () => { throw new Error('base indisponible'); });
    expect(await served(DOORS.at(-1)!, prisma)).not.toMatch(new RegExp(`4271|${CITED}`));
  });

  it.each([
    ['la lecture de sa date échoue', async () => { throw new Error('base indisponible'); }],
    ['sa ligne est absente du résultat', async () => []],
  ])('date du cité inconnue, %s : ni citation, ni identifiant', async (_case, findMany) => {
    const quoting = [{ id: REPLY, replyToId: CITED }, { id: REPLY, replyToId: CITED, replyTo: { id: CITED, content: TEXT } }, { id: 'plain', replyToId: null }];
    const served = await withoutQuotesBelowFloor({ message: { findMany: jest.fn(findMany) } } as never, quoting, () => JOINED);
    expect(served).toEqual([{ id: REPLY, replyToId: null }, { id: REPLY, replyToId: null, replyTo: null }, { id: 'plain', replyToId: null }]);
  });

  describe('citer un message par son seul identifiant', () => {
    // Le vrai service, arrêté à l'écriture : la citation se juge dans `handleMessage` (#26466).
    const sendQuoting = async (prisma: any, replyToId: string, attachmentReplyTo?: Row) => {
      resetParticipantLookupCache();
      prisma.conversation.findUnique = jest.fn(async () => ({ id: CONV, type: 'group', isActive: true }));
      const write = jest.spyOn(MessageProcessor.prototype, 'saveMessage').mockResolvedValue({ ...reply, isDuplicate: true } as never);
      const service = new MessagingService(prisma, { handleNewMessage: async () => undefined } as never);
      const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
      registerSendMessageRoute(app as never, prisma, auth as never, () => service, null as never);
      await app.ready();
      try {
        const res = await app.inject({ method: 'POST', url: `/conversations/${CONV}/messages`, payload: { content: 'je réponds', originalLanguage: 'fr', replyToId, ...(attachmentReplyTo ? { attachmentReplyTo } : {}) } });
        return { status: res.statusCode, body: res.body, sent: write.mock.calls.length };
      } finally {
        write.mockRestore();
        await app.close();
      }
    };
    const missing = async () => {
      const prisma = database(FLOORED);
      prisma.message.findUnique = jest.fn(async () => null);
      return sendQuoting(prisma, CITED);
    };

    it('sous le plancher : la réponse d’un message inexistant, rien n’est envoyé', async () => {
      const refused = await sendQuoting(database(FLOORED), CITED);
      expect(refused).toEqual(await missing());
      expect(refused).toMatchObject({ status: 400, sent: 0 });
    });

    it('sous le plancher, une pièce nommée ne change pas la réponse, et ne se lit pas', async () => {
      const prisma = database(FLOORED);
      prisma.messageAttachment.findUnique = jest.fn(async () => ({ id: LINK, messageId: CITED, mimeType: 'image/jpeg' }));
      expect(await sendQuoting(prisma, CITED, { attachmentId: LINK })).toEqual(await missing());
      expect(prisma.messageAttachment.findUnique).not.toHaveBeenCalled();
    });

    it('plancher illisible : rien n’est envoyé, rien n’est rendu, et l’envoi se rejoue', async () => {
      const prisma = database({ shareLinkId: LINK });
      prisma.conversationShareLink.findUnique = jest.fn(async () => { throw new Error('base indisponible'); });
      const refused = await sendQuoting(prisma, CITED);
      expect(refused).toMatchObject({ status: 503, sent: 0 });
      expect(JSON.parse(refused.body)).toMatchObject({ success: false, code: 'MESSAGE_SEND_RETRYABLE' });
      expect(refused.body).not.toMatch(new RegExp(`4271|${CITED}`));
    });

    it.each([
      ['historique ouvert', {}],
      ['octroi daté d’avant le cité', { historyVisibleFrom: new Date('2026-09-01T00:00:00.000Z') }],
      ['administrateur de la conversation', { ...FLOORED, role: 'admin' }],
    ])('%s : la réponse part', async (_case, join) => {
      expect(await sendQuoting(database(join), CITED)).toMatchObject({ status: 200, sent: 1 });
    });
  });

  it('coût : aucune lecture sans plancher, ni quand la ligne porte la date du cité ; une seule sinon', async () => {
    const findMany = jest.fn(async () => [cited]);
    const prisma = { message: { findMany } } as never;
    await withoutQuotesBelowFloor(prisma, [{ replyToId: CITED }], () => null);
    await withoutQuotesBelowFloor(prisma, [{ replyToId: null }], () => JOINED);
    await withoutQuotesBelowFloor(prisma, [reply], () => JOINED);
    expect(findMany).not.toHaveBeenCalled();

    expect(await withoutQuotesBelowFloor(prisma, [{ replyToId: CITED }, { replyToId: CITED }], () => JOINED)).toEqual([{ replyToId: null }, { replyToId: null }]);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
