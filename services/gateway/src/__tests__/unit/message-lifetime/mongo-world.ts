/** Un monde minimal sur un MongoDB réel : des comptes, une conversation, ses membres, ses messages. */
import type { realPrisma } from '../../helpers/mongod-suite';

export type World = ReturnType<typeof realPrisma>;

let serial = 0;
const unique = (prefix: string) => `${prefix}${Date.now().toString(36)}${(serial += 1)}`;

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const fromNow = (ms: number, base = Date.now()) => new Date(base + ms);

type Over = Record<string, unknown>;

export const anAccount = (prisma: World, over: Over = {}) => {
  const name = unique('u');
  return prisma.user.create({ data: { username: name, firstName: name, lastName: name, email: `${name}@exemple.test`, password: 'x', ...over } as never });
};

export const aConversation = (prisma: World, over: Over = {}) =>
  prisma.conversation.create({ data: { identifier: unique('c'), type: 'group', title: 'Groupe', ...over } as never });

export const aMember = (prisma: World, conversationId: string, userId: string | null, over: Over = {}) =>
  prisma.participant.create({
    data: {
      conversationId, userId, type: userId ? 'user' : 'anonymous', displayName: 'membre', role: 'member',
      permissions: { canSendMessages: true }, sessionTokenHash: unique('s'), ...over,
    } as never,
  });

export const aMessage = (prisma: World, conversationId: string, senderId: string, over: Over = {}) =>
  prisma.message.create({ data: { conversationId, senderId, content: 'texte', deletedAt: null, ...over } as never });

/** Écrit il y a trois heures, avec une durée d'une heure : échu depuis deux heures. */
export const lapsed = (): Over => ({
  lifetimeSeconds: 3600, lifetimeStartedAt: fromNow(-3 * HOUR), lifetimeEndsAt: fromNow(-2 * HOUR), createdAt: fromNow(-3 * HOUR),
});
