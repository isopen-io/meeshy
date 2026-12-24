/** #26334 — les personnes, conversations et messages que les suites de ce dossier posent dans un MongoDB réel. */
import type { realPrisma } from '../../helpers/mongod-suite';

export type RealPrisma = ReturnType<typeof realPrisma>;

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const fromNow = (ms: number) => new Date(Date.now() + ms);

const unique = (() => {
  let made = 0;
  return (prefix: string) => `${prefix}${(made += 1)}`;
})();

export const account = (prisma: RealPrisma, over: Record<string, unknown> = {}) => {
  const name = unique('u');
  return prisma.user.create({ data: { username: name, firstName: name, lastName: name, email: `${name}@exemple.test`, password: 'x', ...over } as never });
};

export const conversation = (prisma: RealPrisma, over: Record<string, unknown> = {}) =>
  prisma.conversation.create({ data: { identifier: unique('c'), type: 'group', title: 'g', ...over } as never });

export const member = (prisma: RealPrisma, conversationId: string, userId: string | null, over: Record<string, unknown> = {}) =>
  prisma.participant.create({
    data: {
      conversationId, userId, type: userId ? 'user' : 'anonymous', displayName: 'm', role: 'member',
      permissions: { canSendMessages: true }, sessionTokenHash: unique('s'), ...over,
    } as never,
  });

export const message = (prisma: RealPrisma, conversationId: string, senderId: string, over: Record<string, unknown> = {}) =>
  prisma.message.create({ data: { conversationId, senderId, content: 'texte', deletedAt: null, ...over } as never });

/** Alice écrit à Bob dans une conversation directe dont les messages vivent `seconds` secondes. */
export const directWorld = async (prisma: RealPrisma, seconds: number) => {
  const [alice, bob] = [await account(prisma), await account(prisma)];
  const conv = await conversation(prisma, { type: 'direct', messageLifetimeSeconds: seconds });
  const [a, b] = [await member(prisma, conv.id, alice.id), await member(prisma, conv.id, bob.id)];
  return { alice, bob, conv, a, b };
};

/** Un message envoyé à `sentAt` dont le minuteur attend encore une réception. */
export const awaiting = (seconds: number, sentAt: Date) => ({
  createdAt: sentAt, lifetimeSeconds: seconds, lifetimeStartedAt: null,
  lifetimeEndsAt: new Date(sentAt.getTime() + 30 * DAY + seconds * 1000),
});

/** Le même, dont le minuteur court depuis `receivedAt`. */
export const received = (seconds: number, receivedAt: Date) => ({
  createdAt: receivedAt, lifetimeSeconds: seconds, lifetimeStartedAt: receivedAt,
  lifetimeEndsAt: new Date(receivedAt.getTime() + seconds * 1000),
});

export const withholdsReceipts = (prisma: RealPrisma, userId: string) =>
  prisma.userPreferences.create({ data: { userId, privacy: { showDeliveryReceipts: false, showReadReceipts: false } } as never });

export const sameBlood = (prisma: RealPrisma, one: string, other: string) => {
  const [userLowId, userHighId] = [one, other].sort() as [string, string];
  return prisma.userRelation.create({ data: { userLowId, userHighId, grantedByLow: 'BLOOD', grantedByHigh: 'BLOOD', levelSince: fromNow(-DAY), origin: 'test' } as never });
};

/** Le même client, dont la lecture de ces modèles tombe : une panne passagère de la base. */
export const failing = (prisma: RealPrisma, ...models: readonly string[]): RealPrisma => new Proxy(prisma, {
  get: (target, key) => (models.includes(String(key))
    ? new Proxy({}, { get: () => async () => { throw new Error('socket timeout'); } })
    : Reflect.get(target, key)),
}) as RealPrisma;
