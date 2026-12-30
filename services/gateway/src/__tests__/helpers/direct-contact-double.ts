import { usableAccountsFindMany } from './usable-accounts';
import { noBlockUserDelegate } from './separation-double';

/** Deux comptes qui se parlent en conversation directe, sans amitié acceptée ni blocage. */
export const directContactOnly = () => ({
  user: { ...noBlockUserDelegate(), findMany: usableAccountsFindMany() },
  userRelation: { findUnique: async () => null, findMany: async () => [] },
  friendRequest: { findFirst: async () => null, findMany: async () => [] },
  participant: { findMany: async () => [{ conversationId: 'dm' }], findFirst: async ({ where }: { where: { messageRequestAt?: unknown } }) => (where.messageRequestAt ? null : { id: 'p' }) },
});
