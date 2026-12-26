import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { agentVoice, type AgentVoiceManager } from '../agentVoice';

type Emitted = { readonly room: string; readonly event: string; readonly payload: unknown };

function world({ agent = 'agent' as string | null, broken = false } = {}) {
  const emitted: Emitted[] = [];
  const published: unknown[] = [];
  const errors: string[] = [];
  const manager: AgentVoiceManager = {
    handleAgentResponse: async (response) => { published.push(response); return 'm1'; },
    getIO: () => ({
      to: (room) => {
        if (broken) throw new Error('io down');
        return { emit: (event, payload) => { emitted.push({ room, event, payload }); } };
      },
    }),
  };
  const voice = agentVoice({ manager, agentId: () => agent, logger: { error: (message: string) => { errors.push(message); } } as never });
  return { voice, emitted, published, errors };
}

describe('agentVoice — l’agent parle en son nom (#24284)', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('publie sous le compte de l’agent, étiqueté agent', async () => {
    const w = world();
    await expect(w.voice.say({ conversationId: 'dm', content: 'Bonjour', language: 'fr' })).resolves.toBe('m1');
    expect(w.published).toEqual([expect.objectContaining({
      type: 'agent:response', conversationId: 'dm', asUserId: 'agent', content: 'Bonjour', originalLanguage: 'fr', messageSource: 'agent',
    })]);
  });

  it('ne publie rien tant que le compte de l’agent est inconnu', async () => {
    const w = world({ agent: null });
    await expect(w.voice.say({ conversationId: 'dm', content: 'Bonjour', language: 'fr' })).resolves.toBeNull();
    expect(w.published).toEqual([]);
  });

  it('montre « écrit… » à la personne seule, le redit, puis l’arrête', () => {
    const w = world();
    w.voice.typing({ conversationId: 'dm', userId: 'awa', writing: true });
    jest.advanceTimersByTime(6500);
    w.voice.typing({ conversationId: 'dm', userId: 'awa', writing: false });
    const before = w.emitted.length;
    jest.advanceTimersByTime(30_000);
    expect(w.emitted).toHaveLength(before);
    expect(new Set(w.emitted.map(({ room }) => room))).toEqual(new Set([ROOMS.user('awa')]));
    expect(w.emitted.map(({ event }) => event)).toEqual([
      SERVER_EVENTS.TYPING_START, SERVER_EVENTS.TYPING_START, SERVER_EVENTS.TYPING_START, SERVER_EVENTS.TYPING_STOP,
    ]);
    expect(w.emitted[0]!.payload).toMatchObject({ userId: 'agent', conversationId: 'dm', isTyping: true });
  });

  it('un canal temps réel en panne ne lève pas', () => {
    const w = world({ broken: true });
    expect(() => w.voice.typing({ conversationId: 'dm', userId: 'awa', writing: false })).not.toThrow();
    expect(w.errors).toHaveLength(1);
  });
});
