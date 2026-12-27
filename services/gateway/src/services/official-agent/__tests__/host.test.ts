import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { askOfficialAssistant, engagementBetweenPeople, setOfficialAgentHost, type OfficialAgentHost } from '../host';

const settle = () => new Promise((resolve) => setImmediate(resolve));

const hostWith = (over: Partial<OfficialAgentHost> = {}, answer = jest.fn<OfficialAgentHost['assistant']['answer']>(async () => undefined)) => {
  setOfficialAgentHost({
    assistant: { answer, welcome: async () => undefined, stop: () => undefined, settled: async () => undefined },
    availability: async () => ({ state: 'ready', provider: 'anthropic' }),
    quota: { spend: async () => null, giveBack: async () => undefined, remaining: async () => 30 },
    talksToAgent: async (conversationId) => conversationId === 'dm-agent',
    ...over,
  } as OfficialAgentHost);
  return answer;
};

const message = { conversationId: 'dm-agent', messageId: 'q', authorUserId: 'awa', messageSource: 'user' };

afterEach(() => setOfficialAgentHost(null));

describe('askOfficialAssistant (#24284)', () => {
  it('transmet le message d’une personne', () => {
    const answer = hostWith();
    askOfficialAssistant(message);
    expect(answer).toHaveBeenCalledWith({ conversationId: 'dm-agent', messageId: 'q', authorUserId: 'awa' });
  });

  it.each([
    ['l’agent lui-même', { messageSource: 'agent' }],
    ['le système', { messageSource: 'system' }],
    ['un invité sans compte', { authorUserId: null }],
  ])('ne transmet pas ce qu’écrit %s', (_who, over) => {
    const answer = hostWith();
    askOfficialAssistant({ ...message, ...over });
    expect(answer).not.toHaveBeenCalled();
  });

  it('sans agent monté, ne fait rien', () => {
    expect(() => askOfficialAssistant(message)).not.toThrow();
  });

  it('un échec de l’agent ne remonte jamais à l’envoi', async () => {
    const rejections: unknown[] = [];
    const listen = (reason: unknown) => rejections.push(reason);
    process.on('unhandledRejection', listen);
    hostWith({}, jest.fn(async () => { throw new Error('boom'); }));
    askOfficialAssistant(message);
    await settle();
    await settle();
    process.off('unhandledRejection', listen);
    expect(rejections).toEqual([]);
  });
});

describe('engagementBetweenPeople — parler à l’agent ne rapporte rien au Jeu', () => {
  const service = () => {
    const credited: string[] = [];
    return {
      credited,
      port: {
        recordActivity: async (_user: string, key: string) => { credited.push(key); return true; },
        recordConversationActivity: async (_user: string, axis: string) => { credited.push(axis); },
        recordMessageSignals: async () => { credited.push('signals'); },
        recordConversationStarted: async () => { credited.push('started'); },
      } as never,
    };
  };
  const creditAll = async (port: NonNullable<ReturnType<typeof engagementBetweenPeople>>) => {
    const credited = await port.recordActivity('awa', 'content.text_message' as never);
    await port.recordConversationActivity('awa', 'conversation' as never, 'c');
    await port.recordMessageSignals?.({} as never);
    await port.recordConversationStarted?.({} as never);
    return credited;
  };

  it('rien avec l’agent, tout entre personnes', async () => {
    hostWith();
    const withAgent = service();
    expect(await creditAll(engagementBetweenPeople(withAgent.port, 'dm-agent')!)).toBe(false);
    expect(withAgent.credited).toEqual([]);
    const withFriend = service();
    expect(await creditAll(engagementBetweenPeople(withFriend.port, 'dm-kofi')!)).toBe(true);
    expect(withFriend.credited).toEqual(['content.text_message', 'conversation', 'signals', 'started']);
  });

  it('sans agent monté, le service du Jeu est rendu tel quel', () => {
    const { port } = service();
    expect(engagementBetweenPeople(port, 'dm-agent')).toBe(port);
    expect(engagementBetweenPeople(null, 'dm-agent')).toBeNull();
  });
});
