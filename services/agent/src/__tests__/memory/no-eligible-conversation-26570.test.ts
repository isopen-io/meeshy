import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MongoPersistence } from '../../memory/mongo-persistence';

/** Prisma traduit `in: []` en une condition que MongoDB évalue document par document : la question ne se pose pas. */
const persistenceWithoutConversation = (readOf: (collection: string) => void) =>
  new MongoPersistence({
    conversation: { findMany: async () => [] },
    agentUserRole: { findMany: async () => (readOf('AgentUserRole'), []) },
    participant: { groupBy: async () => (readOf('Participant'), []), findMany: async () => (readOf('Participant'), []) },
  } as unknown as PrismaClient);

describe('une passe sans conversation à traiter', () => {
  it('ne relit ni les rôles ni les participants', async () => {
    const read: string[] = [];

    await expect(persistenceWithoutConversation((collection) => read.push(collection)).getEligibleConversations()).resolves.toEqual([]);

    expect(read).toEqual([]);
  });
});
