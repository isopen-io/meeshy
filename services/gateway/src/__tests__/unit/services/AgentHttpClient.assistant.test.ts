/** L'agent privé (#24284) vu de la passerelle : ce qui part, ce qui revient, ce qui casse. */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AGENT_SETTINGS_DEFAULTS } from '@meeshy/shared/types/agent-assistant';
import { AgentHttpClient, AgentUnavailableError, type AssistantReplyInput } from '../../../services/AgentHttpClient';

const respond = (body: unknown, status = 200) => {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => ({ ok: status < 300, status, json: async () => body }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};

const INPUT: AssistantReplyInput = { turns: [{ role: 'user', text: 'Bonjour' }], settings: AGENT_SETTINGS_DEFAULTS, language: 'fr', minor: false };
const client = () => new AgentHttpClient('http://agent:3200');
const saved = process.env.AGENT_INTERNAL_TOKEN;

beforeEach(() => { process.env.AGENT_INTERNAL_TOKEN = 't'.repeat(48); });
afterEach(() => {
  if (saved === undefined) delete process.env.AGENT_INTERNAL_TOKEN;
  else process.env.AGENT_INTERNAL_TOKEN = saved;
});

describe('assistantReply', () => {
  it('remet l’échange tel quel et rend le texte', async () => {
    const fetchMock = respond({ success: true, data: { text: 'Salut', model: 'm' } });
    await expect(client().assistantReply(INPUT)).resolves.toEqual({ text: 'Salut' });
    expect(fetchMock.mock.calls[0]![0]).toBe('http://agent:3200/api/agent/assistant/reply');
    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toEqual(INPUT);
  });

  it('un refus du modèle garde son statut 422', async () => {
    respond({ success: false, message: 'declined' }, 422);
    await expect(client().assistantReply(INPUT)).rejects.toMatchObject({ statusCode: 422 });
  });

  it('une réponse sans texte vaut une panne', async () => {
    respond({ success: true, data: {} });
    await expect(client().assistantReply(INPUT)).rejects.toBeInstanceOf(AgentUnavailableError);
  });
});

describe('assistantStatus', () => {
  it.each([
    [{ ready: true, provider: 'anthropic' }, { ready: true, provider: 'anthropic' }],
    [{ ready: 'yes', provider: 3 }, { ready: false, provider: null }],
    [undefined, { ready: false, provider: null }],
  ])('%j se lit %j', async (data, expected) => {
    respond({ success: true, data });
    await expect(client().assistantStatus()).resolves.toEqual(expected);
  });
});
