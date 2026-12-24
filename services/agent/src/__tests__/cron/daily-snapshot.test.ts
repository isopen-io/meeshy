import { runDailySnapshot } from '../../cron/daily-snapshot';

const summaryOf = (conversationId: string) => ({
  conversationId, summary: 'Alice démissionne.', currentTopics: ['démission'], overallTone: 'grave', messageCount: 4, dominantEmotions: [],
});

const snapshotsOf = async (lifetimes: Readonly<Record<string, number | null>>, summarised: readonly string[]) => {
  const upsert = jest.fn(async (_args: { create: { conversationId: string } }) => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  await runDailySnapshot({
    agentConversationSummary: { findMany: async () => summarised.map(summaryOf) },
    conversation: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id in lifetimes ? { messageLifetimeSeconds: lifetimes[where.id] } : null,
    },
    agentUserRole: { findMany: async () => [] },
    conversationMessageStats: { findUnique: async () => null },
    agentAnalysisSnapshot: { upsert, deleteMany: async () => ({ count: 0 }) },
  } as never);
  return upsert.mock.calls.map(([{ create }]) => create.conversationId);
};

describe('l’instantané quotidien (#26374)', () => {
  it('ne range rien d’une conversation à durée de vie, ni d’une conversation introuvable', async () => {
    expect(await snapshotsOf({ ouverte: null, limitee: 3600 }, ['ouverte', 'limitee', 'introuvable'])).toEqual(['ouverte']);
  });
});
