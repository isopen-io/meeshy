import type { AgentHistoryEntry, MessageEntry } from '../../graph/state';
import type { WindowRow } from '../../memory/message-window';
import { RedisStateManager } from '../../memory/redis-state';
import { ConversationScanner } from '../../scheduler/conversation-scanner';
import { memoryRedis } from '../helpers/memory-redis';

const HOUR = 3_600_000;
const CONVERSATION = 'conv-1';
const SECRET = 'démissionne';
const key = (suffix: string) => `agent:${suffix}:${CONVERSATION}`;

const profile = (userId: string) => ({
  userId, displayName: userId, origin: 'observed' as const, personaSummary: `${userId} ${SECRET}`, tone: 'grave',
  vocabularyLevel: 'courant', typicalLength: 'court', emojiUsage: 'jamais', topicsOfExpertise: ['démission'], topicsAvoided: [],
  relationshipMap: {}, catchphrases: [`je ${SECRET} lundi`], responseTriggers: [], silenceTriggers: [], commonEmojis: [],
  reactionPatterns: [], messagesAnalyzed: 12, confidence: 0.8, locked: false,
});

const bot = {
  userId: 'bot', displayName: 'Bot', username: 'bot', systemLanguage: 'fr', source: 'manual' as const,
  role: { ...profile('bot'), personaSummary: 'jovial', catchphrases: [], topicsOfExpertise: [], messagesAnalyzed: 3 },
};

const said: MessageEntry = { id: 'm1', senderId: 'alice', senderName: 'Alice', content: `je ${SECRET} lundi`, timestamp: Date.now() };

type World = {
  /** Ce que la base répond à chaque lecture de la conversation, la dernière réponse se répétant. */
  readonly lifetimes: readonly (number | null | Error)[];
  readonly history?: readonly AgentHistoryEntry[];
  readonly rows?: readonly WindowRow[];
  readonly graphFails?: boolean;
  /** Le cache refuse d'effacer ce qu'un passage d'avant avait rangé. */
  readonly eraseFails?: boolean;
  /** La fenêtre est vide : le scan relit ces lignes en base. */
  readonly stored?: readonly Record<string, unknown>[];
};

async function scan({ lifetimes, history = [], rows = [], graphFails = false, eraseFails = false, stored }: World) {
  const redis = memoryRedis({
    [key('messages')]: JSON.stringify(stored ? [] : [said]),
    [key('summary')]: `Alice ${SECRET}.`,
    [key('profiles')]: JSON.stringify({ alice: profile('alice') }),
    [key('history')]: JSON.stringify(history),
  });
  const erase = redis.del;
  redis.del = async (...keys) => {
    if (eraseFails && keys.includes(key('summary'))) throw new Error('redis');
    return erase(...keys);
  };
  const answers = [...lifetimes];
  const persistence = {
    getRecentMessageCount: async () => 1,
    getRecentUniqueAuthors: async () => 1,
    evictRecentlyActiveUsers: async () => 0,
    evictStaleRoles: async () => 0,
    touchUserRoles: async () => undefined,
    getControlledUsers: async () => [bot],
    getAgentConfig: async () => ({ autoPickupEnabled: false }),
    getAgentMessageEngagement: async () => [],
    getRecentMessages: async () => [...(stored ?? [])],
    updateScanStatus: async () => undefined,
    updateAnalytics: async () => undefined,
    getConversationWithType: async () => {
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer instanceof Error) throw answer;
      return { type: 'group', title: 'Équipe', description: null, messageLifetimeSeconds: answer };
    },
    upsertSummary: jest.fn(async () => undefined),
    upsertUserRole: jest.fn(async () => undefined),
    upsertGlobalProfile: jest.fn(async () => undefined),
    forgetAnalysis: jest.fn(async () => undefined),
    createScanLog: jest.fn(async (_log: Record<string, unknown>) => undefined),
  };
  const tracerRef = { current: null as null | { recordNode: (name: string, data: unknown) => void } };
  const given: Record<string, unknown>[] = [];
  const graph = {
    invoke: async (state: Record<string, unknown>) => {
      given.push(state);
      const cost = { inputTokens: 10, outputTokens: 5, latencyMs: 1, model: 'test' };
      tracerRef.current?.recordNode('strategist', { ...cost, extra: { decision: 'intervene', reason: `Alice ${SECRET}`, plannedMessages: 1 } });
      if (graphFails) throw new Error(`réponse illisible : Alice ${SECRET}`);
      return {
        summary: `Alice ${SECRET} lundi.`,
        toneProfiles: { alice: profile('alice'), bot: profile('bot') },
        agentHistory: [{ userId: 'bot', topic: 'le départ', contentHash: 'h', timestamp: Date.now() }],
        pendingActions: [],
      };
    },
  };
  const quiet = [jest.spyOn(console, 'error'), jest.spyOn(console, 'log')].map((spy) => spy.mockImplementation(() => undefined));
  const scanner = new ConversationScanner(
    graph as never,
    persistence as never,
    new RedisStateManager(redis as never, async () => rows),
    { enqueue: async () => 'id', getScheduledTopicsForConversation: async () => [] } as never,
    redis as never,
    { getConfig: async () => null, getGlobalConfig: async () => null } as never,
    {
      canSendMessage: async () => ({ allowed: true, remaining: 10, current: 0, max: 10 }),
      canBurst: async () => ({ allowed: true, minutesUntilNext: 0 }),
      getTodayStats: async () => ({ messagesUsed: 0, usersActive: 0, isWeekend: false }),
      canSpendLlm: async () => ({ allowed: true, spentUsd: 0, budgetUsd: 10 }),
    } as never,
    tracerRef as never,
  );
  await scanner.scanConversation(CONVERSATION);
  await new Promise((resolve) => setImmediate(resolve));
  quiet.forEach((spy) => spy.mockRestore());

  const learned = [persistence.upsertSummary, persistence.upsertUserRole, persistence.upsertGlobalProfile].flatMap((write) => write.mock.calls);
  return {
    given: given[0] as { readonly messages: readonly MessageEntry[]; readonly summary: string; readonly toneProfiles: object; readonly agentHistory: readonly AgentHistoryEntry[]; readonly recentTopicCategories: readonly string[] },
    learned,
    forgotten: persistence.forgetAnalysis.mock.calls,
    log: persistence.createScanLog.mock.calls[0]?.[0] as { readonly outcome: string; readonly nodeResults: Record<string, { readonly extra: Record<string, unknown>; readonly inputTokens: number }> },
    stored: (suffix: string) => redis.store.get(key(suffix)) ?? null,
  };
}

const topic = (name: string, ageMs: number): AgentHistoryEntry => ({ userId: 'bot', topic: name, contentHash: name, timestamp: Date.now() - ageMs });

describe('un scan range ce qu’il a appris d’une conversation sans durée de vie', () => {
  it('le résumé, les profils et le journal du scan', async () => {
    const world = await scan({ lifetimes: [null] });
    expect(world.given.summary).toContain(SECRET);
    expect(world.stored('summary')).toBe(`Alice ${SECRET} lundi.`);
    expect(world.stored('profiles')).toContain(SECRET);
    expect(world.learned).toHaveLength(3);
    expect(world.forgotten).toEqual([]);
    expect(world.log.nodeResults.strategist.extra.reason).toContain(SECRET);
  });
});

describe('une conversation à durée de vie ne laisse aucune analyse derrière elle (#26374)', () => {
  it('le scan ne range ni résumé, ni profil, et n’apprend rien des membres', async () => {
    const world = await scan({ lifetimes: [3600] });
    expect(world.learned).toEqual([]);
    expect(world.stored('summary')).toBeNull();
    expect(world.stored('profiles')).toBeNull();
  });

  it('un résumé rangé avant elle ne repart pas vers le modèle, et s’efface', async () => {
    const world = await scan({ lifetimes: [3600] });
    expect(world.given.summary).toBe('');
    expect(world.given.toneProfiles).toEqual({});
    expect(world.forgotten).toEqual([[CONVERSATION]]);
  });

  it('même quand l’effacement échoue, rien d’avant ne repart', async () => {
    const world = await scan({ lifetimes: [3600], eraseFails: true });
    expect(world.stored('summary')).toContain(SECRET);
    expect(world.given.summary).toBe('');
    expect(world.given.toneProfiles).toEqual({});
  });

  it('le journal du scan garde ses mesures et sa décision, aucun texte', async () => {
    const world = await scan({ lifetimes: [3600] });
    expect(JSON.stringify(world.log)).not.toContain(SECRET);
    expect(world.log.nodeResults.strategist).toEqual(expect.objectContaining({ inputTokens: 10, extra: { decision: 'intervene', plannedMessages: 1 } }));
  });

  it('le journal d’un scan tombé non plus', async () => {
    const world = await scan({ lifetimes: [3600], graphFails: true });
    expect(world.log.outcome).toBe('error');
    expect(JSON.stringify(world.log)).not.toContain(SECRET);
  });

  it('la durée posée pendant le scan compte : rien de ce qu’il vient d’apprendre ne se range', async () => {
    const world = await scan({ lifetimes: [null, 3600] });
    expect(world.learned).toEqual([]);
    expect(world.stored('summary')).not.toContain('lundi');
    expect(JSON.stringify(world.log)).not.toContain(SECRET);
  });

  it('une relecture qui échoue ne range rien et n’efface rien', async () => {
    const world = await scan({ lifetimes: [null, new Error('mongo')] });
    expect(world.learned).toEqual([]);
    expect(world.forgotten).toEqual([]);
    expect(world.stored('summary')).toBe(`Alice ${SECRET}.`);
  });

  it('la durée retirée, un message qui a encore la sienne suffit à ne rien ranger', async () => {
    const row = { id: 'm1', deletedAt: null, expiresAt: null, viewOnceBurnedAt: null, lifetimeEndsAt: new Date(Date.now() + HOUR) };
    const world = await scan({ lifetimes: [null], rows: [row] });
    expect(world.learned).toEqual([]);
    expect(JSON.stringify(world.log)).not.toContain(SECRET);
  });

  it('les sujets que l’assistant a abordés partent en même temps que les messages', async () => {
    const world = await scan({ lifetimes: [3600], history: [topic('la démission', 2 * HOUR), topic('le café', HOUR / 2)] });
    expect(world.given.agentHistory.map((entry) => entry.topic)).toEqual(['le café']);
    expect(world.given.recentTopicCategories).toEqual(['le café']);
    expect((JSON.parse(world.stored('history') ?? '[]') as AgentHistoryEntry[]).map((entry) => entry.topic)).toEqual(['le café', 'le départ']);
  });
});

describe('un message protégé n’est jamais donné au modèle (#26387)', () => {
  it('le scan qui relit la base le laisse de côté, et ne le range pas dans la fenêtre', async () => {
    const row = (id: string, over: Record<string, unknown> = {}) => ({ id, senderId: 'alice', content: `${id} ${SECRET}`, createdAt: new Date(), sender: null, replyToId: null, originalLanguage: 'fr', lifetimeEndsAt: null, ...over });
    const world = await scan({ lifetimes: [null], stored: [row('m3', { isViewOnce: true }), row('m2', { isBlurred: true }), row('m1')] });
    expect(world.given.messages.map((message) => message.id)).toEqual(['m1']);
    expect((JSON.parse(world.stored('messages') ?? '[]') as MessageEntry[]).map((message) => message.id)).toEqual(['m1']);
  });
});
