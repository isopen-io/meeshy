/**
 * #26183 — le monde des témoins « une réponse à un éphémère échu ne sort plus ».
 *
 * Trois personnes lisent la réponse : `u-dead` (le message cité est échu pour
 * lui), `u-live` (il vit encore), et l'invité `p-guest`, échu lui aussi, dont la
 * clé est un `Participant.id`.
 */
import { jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { loadSealedQuoteAudience } from '../../socketio/quotedEphemeralAudience';
import { matchesMongoWhere, type MongoDocument } from './mongo-where';

export const CONV = 'aaaaaaaaaaaaaaaaaaaaaaaa';
export const REPLY = 'bbbbbbbbbbbbbbbbbbbbbbbb';
export const QUOTED = 'cccccccccccccccccccccccc';
export const ORDINARY = 'dddddddddddddddddddddddd';
/** Une réponse à un message ordinaire : rien de ce qu'elle cite ne meurt. */
export const TO_ORDINARY = 'eeeeeeeeeeeeeeeeeeeeeeee';
export const DIED = new Date(Date.now() - 60_000);
const WRITTEN = new Date(Date.now() - 120_000);

const member = (id: string, userId: string | null): MongoDocument => ({
  id, userId, conversationId: CONV, isActive: true, bannedAt: null, leftAt: null, role: 'member', type: userId ? 'user' : 'anonymous',
  joinedAt: new Date(0), shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, messageRequestAt: null,
  user: userId ? { role: 'USER', isActive: true, deletedAt: null, username: userId, displayName: null } : null,
});
const MEMBERS = [member('p-author', 'u-author'), member('p-dead', 'u-dead'), member('p-live', 'u-live'), member('p-guest', null)];

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, conversationId: CONV, senderId: 'p-author', createdAt: WRITTEN, replyToId: null, ephemeralDuration: null, effectFlags: 0,
  expiresAt: null, deletedAt: null, viewOnceBurnedAt: null, encryptionMode: null, isViewOnce: false, isBlurred: false,
  isEncrypted: false, messageType: 'text', userDeletions: [], ...over,
});

/** Une seconde ligne du même compte dans la conversation, quittée depuis. */
export const LEFT_DOUBLE: MongoDocument = { ...member('p-dead-left', 'u-dead'), isActive: false, leftAt: WRITTEN };

export type World = { readonly deadlines?: 'read' | 'unreadable' | 'truncated'; readonly quotedAuthor?: string; readonly facts?: 'read' | 'unreadable'; readonly readers?: 'read' | 'unreadable'; readonly alsoMembers?: readonly MongoDocument[]; readonly diedFor?: string };

export function world({ deadlines = 'read', quotedAuthor = 'p-other', facts = 'read', readers = 'read', alsoMembers = [], diedFor = 'p-dead' }: World = {}) {
  const messages = [row(REPLY, { replyToId: QUOTED }), row(TO_ORDINARY, { replyToId: ORDINARY }), row(QUOTED, { senderId: quotedAuthor, ephemeralDuration: 60 }), row(ORDINARY)];
  const lapsed = [
    { messageId: QUOTED, participantId: diedFor, ephemeralExpiresAt: DIED, participant: { userId: 'u-dead' } },
    { messageId: QUOTED, participantId: 'p-guest', ephemeralExpiresAt: DIED, participant: { userId: null } },
  ];
  const prisma = {
    message: {
      findUnique: jest.fn(async (args: any) => {
        if (facts === 'unreadable' && !args.select.conversationId) throw new Error('db');
        return messages.find(({ id }) => id === args.where.id) ?? null;
      }),
      findFirst: jest.fn(async () => null),
      findMany: jest.fn(async (args: any) => {
        if (facts === 'unreadable' && args.select.createdAt && !args.select.senderId) throw new Error('db');
        return messages.filter(({ id }) => args.where.id.in.includes(id));
      }),
      update: jest.fn(async () => ({})),
    },
    messageStatusEntry: {
      findMany: jest.fn(async (args: any) => {
        if (deadlines === 'unreadable') throw new Error('db');
        if (deadlines === 'truncated') return Array.from({ length: args.take }, (_, index) => ({ ...lapsed[0], participantId: `p-${index}`, participant: { userId: `u-${index}` } }));
        const readerIds: string[] | undefined = args.where.participantId?.in;
        return lapsed.filter((entry) => !readerIds || readerIds.includes(entry.participantId));
      }),
    },
    participant: { findUnique: jest.fn(async (args: any) => MEMBERS.find(({ id }) => id === args.where.id) ?? null), findMany: jest.fn(async (args: any) => {
      // Les seuls ids d'un compte : la lecture que fait `accountParticipantIds`.
      if (readers === 'unreadable' && Object.keys(args.where).join() === 'userId') throw new Error('db');
      return [...MEMBERS, ...alsoMembers].filter((entry) => matchesMongoWhere(entry, args.where));
    }) },
    conversationShareLink: { findMany: jest.fn(async () => []) },
    userMessageDeletion: { findMany: jest.fn(async () => []) },
    conversation: { findUnique: jest.fn(async (args: any) => (args.select?.participants ? { participants: MEMBERS } : null)) },
    user: { findUnique: jest.fn(async () => ({ username: 'author', displayName: 'Author', avatar: null })), findMany: jest.fn(async () => []) },
    userBlock: { findMany: jest.fn(async () => []) },
    mention: { findMany: jest.fn(async () => []), deleteMany: jest.fn(async () => ({ count: 0 })) },
  };
  return prisma as never;
}

export const quoteOf = (prisma: never) => loadSealedQuoteAudience(prisma, { id: QUOTED }, null);

export const recorder = () => {
  const emitted: Array<{ rooms: readonly string[]; except: readonly string[]; event: string }> = [];
  const target = (rooms: readonly string[], except: readonly string[]) => ({
    to: (more: string | string[]) => target([...rooms, ...[more].flat()], except),
    except: (out: string | string[]) => target(rooms, [...except, ...[out].flat()]),
    emit: (event: string) => { emitted.push({ rooms, except, event }); },
  });
  const io = { to: (rooms: string | string[]) => target([rooms].flat(), []), sockets: { adapter: { rooms: new Map() } } };
  const reaches = (key: string) => emitted.some(({ rooms, except }) =>
    !except.includes(ROOMS.user(key)) && (rooms.includes(ROOMS.user(key)) || rooms.includes(ROOMS.conversation(CONV))));
  return { io: io as never, emitted, reaches };
};
