import { ConversationScanner } from '../../scheduler/conversation-scanner';

function makeMessage(overrides: Partial<{ id: string; senderId: string; senderName: string; content: string }> = {}) {
  return {
    id: 'm1', senderId: 'user1', senderName: 'Alice', content: 'Hello world', timestamp: Date.now(),
    ...overrides,
  };
}

function makeControlledUser(id = 'bot1', source = 'manual' as const) {
  return {
    userId: id,
    displayName: 'Bot',
    username: id,
    systemLanguage: 'fr',
    source,
    role: {
      userId: id, displayName: 'Bot', origin: 'archetype' as const, personaSummary: '', tone: 'neutre',
      vocabularyLevel: 'courant', typicalLength: 'court', emojiUsage: 'jamais',
      topicsOfExpertise: [], topicsAvoided: [], relationshipMap: {}, catchphrases: [],
      responseTriggers: [], silenceTriggers: [], commonEmojis: [], reactionPatterns: [],
      messagesAnalyzed: 10, confidence: 0.8, locked: false,
    },
  };
}

function makePotentialUser(id: string) {
  return {
    id,
    displayName: 'Potential ' + id,
    username: 'user_' + id,
    systemLanguage: 'fr',
    agentGlobalProfile: {
      personaSummary: 'Global persona',
      tone: 'enthousiaste',
      vocabularyLevel: 'courant',
      typicalLength: 'moyen',
      emojiUsage: 'occasionnel',
      topicsOfExpertise: ['AI'],
      topicsAvoided: [],
      catchphrases: ['Hello!'],
      commonEmojis: ['🤖'],
      reactionPatterns: ['👍'],
      messagesAnalyzed: 20,
      confidence: 0.9,
      locked: false,
    }
  };
}

function makePersistence(overrides: Record<string, jest.Mock> = {}) {
  return {
    getRecentMessageCount: jest.fn().mockResolvedValue(1),
    getRecentUniqueAuthors: jest.fn().mockResolvedValue(1),
    evictRecentlyActiveUsers: jest.fn().mockResolvedValue(0),
    evictStaleRoles: jest.fn().mockResolvedValue(0),
    touchUserRoles: jest.fn().mockResolvedValue(undefined),
    getControlledUsers: jest.fn().mockResolvedValue([makeControlledUser()]),
    getAgentConfig: jest.fn().mockResolvedValue({
      autoPickupEnabled: true,
      maxControlledUsers: 3,
      inactivityThresholdHours: 30,
      excludedRoles: [],
      excludedUserIds: [],
    }),
    getConversationContext: jest.fn().mockResolvedValue({ title: 'Test', description: null }),
    getConversationWithType: jest.fn().mockResolvedValue({ type: 'group', title: 'Test', messageLifetimeSeconds: null }),
    getAgentMessageEngagement: jest.fn().mockResolvedValue([]),
    getRecentMessages: jest.fn().mockResolvedValue([]),
    getPotentialControlledUsers: jest.fn().mockResolvedValue([]),
    getLeastActiveParticipants: jest.fn().mockResolvedValue([]),
    updateAnalytics: jest.fn().mockResolvedValue(undefined),
    upsertUserRole: jest.fn().mockResolvedValue(undefined),
    createScanLog: jest.fn().mockResolvedValue(undefined),
    updateScanStatus: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  } as any;
}

function makeStateManager(messages = [makeMessage()]) {
  return {
    getMessages: jest.fn().mockResolvedValue(messages),
    getSummary: jest.fn().mockResolvedValue(''),
    getToneProfiles: jest.fn().mockResolvedValue({}),
    setSummary: jest.fn().mockResolvedValue(undefined),
    setToneProfiles: jest.fn().mockResolvedValue(undefined),
    setMessages: jest.fn().mockResolvedValue(undefined),
    getAgentHistory: jest.fn().mockResolvedValue([]),
    setAgentHistory: jest.fn().mockResolvedValue(undefined),
    getTodayActiveUserIds: jest.fn().mockResolvedValue([]),
    isOnCooldown: jest.fn().mockResolvedValue(false),
    getLastAgentUserId: jest.fn().mockResolvedValue(null),
    getEngagementData: jest.fn().mockResolvedValue([]),
  } as any;
}

function makeRedis() {
  return { set: jest.fn().mockResolvedValue('1'), del: jest.fn().mockResolvedValue(1), get: jest.fn().mockResolvedValue(null), publish: jest.fn().mockResolvedValue(1) } as any;
}

describe('ConversationScanner — Dynamic User Pickup', () => {
  it('includes potential users when autoPickupEnabled is true and capacity remains', async () => {
    const graph = { invoke: jest.fn().mockResolvedValue({ pendingActions: [] }) };
    const persistence = makePersistence({
      getPotentialControlledUsers: jest.fn().mockResolvedValue([makePotentialUser('p1')]),
    });

    const scanner = new ConversationScanner(
      graph,
      persistence,
      makeStateManager(),
      { enqueue: jest.fn().mockResolvedValue('mock-id'), getScheduledTopicsForConversation: jest.fn().mockResolvedValue([]) } as any,
      makeRedis(),
      { getConfig: jest.fn().mockResolvedValue(null), getGlobalConfig: jest.fn().mockResolvedValue(null) } as any,
      {
        canSendMessage: jest.fn().mockResolvedValue({ allowed: true, remaining: 10 }),
        canBurst: jest.fn().mockResolvedValue({ allowed: true }),
        canScanConversation: jest.fn().mockResolvedValue({ allowed: true, current: 0, max: 50 }),
        recordScannedConversation: jest.fn().mockResolvedValue(undefined),
        getTodayStats: jest.fn().mockResolvedValue({ messagesUsed: 0, usersActive: 0 }),
        canSpendLlm: jest.fn().mockResolvedValue({ allowed: true, spentUsd: 0, budgetUsd: 10 }),
      } as any
    );

    await scanner.scanConversation('conv-1');

    // With 1 existing controlled user (< 3 max), threshold from config (30h) applies
    expect(persistence.getPotentialControlledUsers).toHaveBeenCalledWith('conv-1', 2, 30, [], []);
    const invokeArgs = graph.invoke.mock.calls[0][0];
    expect(invokeArgs.controlledUsers).toHaveLength(2); // 1 manual + 1 potential
    expect(invokeArgs.controlledUsers.find((u: any) => u.source === 'auto_rule')).toBeDefined();
    expect(invokeArgs.controlledUsers.find((u: any) => u.userId === 'p1').role.tone).toBe('enthousiaste');
  });

  it('uses bootstrap fallback (getLeastActiveParticipants) when no inactive users found and 0 controlled users', async () => {
    const graph = { invoke: jest.fn().mockResolvedValue({ pendingActions: [] }) };
    const persistence = makePersistence({
      getControlledUsers: jest.fn().mockResolvedValue([]),
      getPotentialControlledUsers: jest.fn().mockResolvedValue([]),
      getLeastActiveParticipants: jest.fn().mockResolvedValue([makePotentialUser('fallback1')]),
    });

    const scanner = new ConversationScanner(
      graph,
      persistence,
      makeStateManager(),
      { enqueue: jest.fn().mockResolvedValue('mock-id'), getScheduledTopicsForConversation: jest.fn().mockResolvedValue([]) } as any,
      makeRedis(),
      { getConfig: jest.fn().mockResolvedValue(null), getGlobalConfig: jest.fn().mockResolvedValue(null) } as any,
      {
        canSendMessage: jest.fn().mockResolvedValue({ allowed: true, remaining: 10 }),
        canBurst: jest.fn().mockResolvedValue({ allowed: true }),
        canScanConversation: jest.fn().mockResolvedValue({ allowed: true, current: 0, max: 50 }),
        recordScannedConversation: jest.fn().mockResolvedValue(undefined),
        getTodayStats: jest.fn().mockResolvedValue({ messagesUsed: 0, usersActive: 0 }),
        canSpendLlm: jest.fn().mockResolvedValue({ allowed: true, spentUsd: 0, budgetUsd: 10 }),
      } as any,
    );

    await scanner.scanConversation('conv-1');

    expect(persistence.getLeastActiveParticipants).toHaveBeenCalledWith('conv-1', 3, [], [], 30);
    expect(graph.invoke).toHaveBeenCalled();
    const invokeArgs = graph.invoke.mock.calls[0][0];
    expect(invokeArgs.controlledUsers).toHaveLength(1);
    expect(invokeArgs.controlledUsers[0].userId).toBe('fallback1');
    expect(persistence.upsertUserRole).toHaveBeenCalled();
  });

  it('does not use bootstrap fallback when auto-pickup already found users', async () => {
    const graph = { invoke: jest.fn().mockResolvedValue({ pendingActions: [] }) };
    const persistence = makePersistence({
      getControlledUsers: jest.fn().mockResolvedValue([]),
      getPotentialControlledUsers: jest.fn().mockResolvedValue([makePotentialUser('p1')]),
      getLeastActiveParticipants: jest.fn().mockResolvedValue([]),
    });

    const scanner = new ConversationScanner(
      graph,
      persistence,
      makeStateManager(),
      { enqueue: jest.fn().mockResolvedValue('mock-id'), getScheduledTopicsForConversation: jest.fn().mockResolvedValue([]) } as any,
      makeRedis(),
      { getConfig: jest.fn().mockResolvedValue(null), getGlobalConfig: jest.fn().mockResolvedValue(null) } as any,
      {
        canSendMessage: jest.fn().mockResolvedValue({ allowed: true, remaining: 10 }),
        canBurst: jest.fn().mockResolvedValue({ allowed: true }),
        canScanConversation: jest.fn().mockResolvedValue({ allowed: true, current: 0, max: 50 }),
        recordScannedConversation: jest.fn().mockResolvedValue(undefined),
        getTodayStats: jest.fn().mockResolvedValue({ messagesUsed: 0, usersActive: 0 }),
        canSpendLlm: jest.fn().mockResolvedValue({ allowed: true, spentUsd: 0, budgetUsd: 10 }),
      } as any,
    );

    await scanner.scanConversation('conv-1');

    expect(persistence.getLeastActiveParticipants).not.toHaveBeenCalled();
    expect(graph.invoke).toHaveBeenCalled();
  });

  it('uses standard inactivity threshold (72h) when >= 3 controlled users exist', async () => {
    const graph = { invoke: jest.fn().mockResolvedValue({ pendingActions: [] }) };
    const persistence = makePersistence({
      getControlledUsers: jest.fn().mockResolvedValue([
        makeControlledUser('bot1'), makeControlledUser('bot2'), makeControlledUser('bot3'),
      ]),
      getAgentConfig: jest.fn().mockResolvedValue({
        autoPickupEnabled: true,
        maxControlledUsers: 5,
        inactivityThresholdHours: 30,
        excludedRoles: [],
        excludedUserIds: [],
      }),
      getPotentialControlledUsers: jest.fn().mockResolvedValue([]),
    });

    const scanner = new ConversationScanner(
      graph,
      persistence,
      makeStateManager(),
      { enqueue: jest.fn().mockResolvedValue('mock-id'), getScheduledTopicsForConversation: jest.fn().mockResolvedValue([]) } as any,
      makeRedis(),
      { getConfig: jest.fn().mockResolvedValue(null), getGlobalConfig: jest.fn().mockResolvedValue(null) } as any,
      {
        canSendMessage: jest.fn().mockResolvedValue({ allowed: true, remaining: 10 }),
        canBurst: jest.fn().mockResolvedValue({ allowed: true }),
        canScanConversation: jest.fn().mockResolvedValue({ allowed: true, current: 0, max: 50 }),
        recordScannedConversation: jest.fn().mockResolvedValue(undefined),
        getTodayStats: jest.fn().mockResolvedValue({ messagesUsed: 0, usersActive: 0 }),
        canSpendLlm: jest.fn().mockResolvedValue({ allowed: true, spentUsd: 0, budgetUsd: 10 }),
      } as any,
    );

    await scanner.scanConversation('conv-1');

    // >= 3 controlled users: full 30h threshold used
    expect(persistence.getPotentialControlledUsers).toHaveBeenCalledWith('conv-1', 2, 30, [], []);
  });

  it('bootstrap fallback picks up to 3 participants for multi-user conversations', async () => {
    const graph = { invoke: jest.fn().mockResolvedValue({ pendingActions: [] }) };
    const persistence = makePersistence({
      getControlledUsers: jest.fn().mockResolvedValue([]),
      getPotentialControlledUsers: jest.fn().mockResolvedValue([]),
      getLeastActiveParticipants: jest.fn().mockResolvedValue([
        makePotentialUser('fb1'), makePotentialUser('fb2'), makePotentialUser('fb3'),
      ]),
      getAgentConfig: jest.fn().mockResolvedValue({
        autoPickupEnabled: true,
        maxControlledUsers: 5,
        inactivityThresholdHours: 30,
        excludedRoles: [],
        excludedUserIds: [],
      }),
    });

    const scanner = new ConversationScanner(
      graph,
      persistence,
      makeStateManager(),
      { enqueue: jest.fn().mockResolvedValue('mock-id'), getScheduledTopicsForConversation: jest.fn().mockResolvedValue([]) } as any,
      makeRedis(),
      { getConfig: jest.fn().mockResolvedValue(null), getGlobalConfig: jest.fn().mockResolvedValue(null) } as any,
      {
        canSendMessage: jest.fn().mockResolvedValue({ allowed: true, remaining: 10 }),
        canBurst: jest.fn().mockResolvedValue({ allowed: true }),
        canScanConversation: jest.fn().mockResolvedValue({ allowed: true, current: 0, max: 50 }),
        recordScannedConversation: jest.fn().mockResolvedValue(undefined),
        getTodayStats: jest.fn().mockResolvedValue({ messagesUsed: 0, usersActive: 0 }),
        canSpendLlm: jest.fn().mockResolvedValue({ allowed: true, spentUsd: 0, budgetUsd: 10 }),
      } as any,
    );

    await scanner.scanConversation('conv-1');

    expect(persistence.getLeastActiveParticipants).toHaveBeenCalledWith('conv-1', 3, [], [], 30);
    expect(graph.invoke).toHaveBeenCalled();
    const invokeArgs = graph.invoke.mock.calls[0][0];
    expect(invokeArgs.controlledUsers).toHaveLength(3);
    expect(persistence.upsertUserRole).toHaveBeenCalledTimes(3);
  });

  it('does not include potential users if autoPickupEnabled is false', async () => {
    const graph = { invoke: jest.fn().mockResolvedValue({ pendingActions: [] }) };
    const persistence = makePersistence({
      getAgentConfig: jest.fn().mockResolvedValue({ autoPickupEnabled: false, maxControlledUsers: 5 }),
    });

    const scanner = new ConversationScanner(graph, persistence, makeStateManager(), { enqueue: jest.fn().mockResolvedValue('mock-id'), getScheduledTopicsForConversation: jest.fn().mockResolvedValue([]) } as any, makeRedis(), { getConfig: jest.fn().mockResolvedValue(null), getGlobalConfig: jest.fn().mockResolvedValue(null) } as any, {
      canSendMessage: jest.fn().mockResolvedValue({ allowed: true, remaining: 10 }),
      canBurst: jest.fn().mockResolvedValue({ allowed: true }),
      canScanConversation: jest.fn().mockResolvedValue({ allowed: true, current: 0, max: 50 }),
      recordScannedConversation: jest.fn().mockResolvedValue(undefined),
      getTodayStats: jest.fn().mockResolvedValue({ messagesUsed: 0, usersActive: 0 }),
      canSpendLlm: jest.fn().mockResolvedValue({ allowed: true, spentUsd: 0, budgetUsd: 10 }),
    } as any);

    await scanner.scanConversation('conv-1');

    expect(persistence.getPotentialControlledUsers).not.toHaveBeenCalled();
    const invokeArgs = graph.invoke.mock.calls[0][0];
    expect(invokeArgs.controlledUsers).toHaveLength(1);
  });

  it('evicts recently reconnected users when a manual rescan is triggered', async () => {
    const graph = { invoke: jest.fn().mockResolvedValue({ pendingActions: [] }) };
    const persistence = makePersistence({
      evictRecentlyActiveUsers: jest.fn().mockResolvedValue(2),
      evictStaleRoles: jest.fn().mockResolvedValue(0),
      touchUserRoles: jest.fn().mockResolvedValue(undefined),
    });

    const scanner = new ConversationScanner(
      graph,
      persistence,
      makeStateManager(),
      { enqueue: jest.fn().mockResolvedValue('mock-id'), getScheduledTopicsForConversation: jest.fn().mockResolvedValue([]) } as any,
      makeRedis(),
      { getConfig: jest.fn().mockResolvedValue(null), getGlobalConfig: jest.fn().mockResolvedValue(null) } as any,
      {
        canSendMessage: jest.fn().mockResolvedValue({ allowed: true, remaining: 10 }),
        canBurst: jest.fn().mockResolvedValue({ allowed: true }),
        canScanConversation: jest.fn().mockResolvedValue({ allowed: true, current: 0, max: 50 }),
        recordScannedConversation: jest.fn().mockResolvedValue(undefined),
        getTodayStats: jest.fn().mockResolvedValue({ messagesUsed: 0, usersActive: 0 }),
        canSpendLlm: jest.fn().mockResolvedValue({ allowed: true, spentUsd: 0, budgetUsd: 10 }),
      } as any,
    );

    await scanner.scanConversation('conv-1');

    expect(persistence.evictRecentlyActiveUsers).toHaveBeenCalledTimes(1);
  });
});
