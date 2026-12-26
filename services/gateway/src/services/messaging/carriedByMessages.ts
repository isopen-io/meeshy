/**
 * Ce que portent des messages — leurs pièces, leurs réactions — sans parcourir la collection entière (#26474).
 *
 * Ni `MessageAttachment` ni `Reaction` ne porte la conversation. Filtrées par la relation `message`, elles étaient
 * jointes une à une à leur message, toutes conversations confondues. On part donc des messages, que l'index
 * [conversationId, deletedAt, createdAt] donne, et l'index `messageId` rend ce qu'ils portent en UNE recherche par
 * mois de messages : une recherche par message coûte huit fois plus sur un fil de 30 000 messages.
 */
import type { Prisma } from '@meeshy/shared/prisma/client';

type Stage = Prisma.InputJsonObject;

export const oid = (id: string): Stage => ({ $oid: id });
export const mongoDate = (at: Date): Stage => ({ $date: at.toISOString() });

/** Une conversation, et l'instant avant lequel ce lecteur n'en lit rien (`null` : il lit tout). */
export type ReadableConversation = { readonly conversationId: string; readonly since: Date | null };

/** Les messages vivants de ces conversations. `null` strict, comme Prisma : un champ absent n'y répond pas. */
export const liveMessagesOf = (conversations: readonly ReadableConversation[]): Stage => {
  const whole = conversations.filter(({ since }) => !since).map(({ conversationId }) => oid(conversationId));
  const clauses: Stage[] = [
    ...(whole.length > 0 ? [{ conversationId: { $in: whole } }] : []),
    ...conversations.flatMap(({ conversationId, since }) => (since ? [{ conversationId: oid(conversationId), createdAt: { $gte: mongoDate(since) } }] : [])),
  ];
  return { $match: { ...(clauses.length === 1 ? clauses[0] : { $or: clauses }), deletedAt: { $eq: null, $exists: true } } };
};

/** À la suite de {@link liveMessagesOf} : les lignes de `collection` que portent ces messages, passées par `keep`. */
export const carriedBy = (collection: 'MessageAttachment' | 'Reaction', keep: readonly Stage[]): Stage[] => [
  { $group: { _id: { $dateTrunc: { date: '$createdAt', unit: 'month' } }, ids: { $push: '$_id' } } },
  { $lookup: { from: collection, localField: 'ids', foreignField: 'messageId', as: 'carried', pipeline: [...keep] } },
  { $unwind: '$carried' },
  { $replaceRoot: { newRoot: '$carried' } },
];

export type RawId = { readonly _id: { readonly $oid: string } };
