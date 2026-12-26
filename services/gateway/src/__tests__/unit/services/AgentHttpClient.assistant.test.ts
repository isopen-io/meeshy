/** L'agent privé (#24284) vu de la passerelle : ce qui part, ce qui revient, ce qui casse. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AGENT_SETTINGS_DEFAULTS } from '@meeshy/shared/types/agent-assistant';
import { AgentHttpClient, AgentUnavailableError, type AssistantReplyInput } from '../../../services/AgentHttpClient';

const respond = (body: unknown, status = 200) => {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => ({ ok: status < 300, status, json: async () => body }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};

const INPUT: AssistantReplyInput = { provider: 'anthropic', turns: [{ role: 'user', text: 'Bonjour' }], settings: AGENT_SETTINGS_DEFAULTS, language: 'fr', minor: false };
const client = () => new AgentHttpClient('http://agent:3200');
const realFetch = global.fetch;
const saved = process.env.AGENT_INTERNAL_TOKEN;

beforeEach(() => { process.env.AGENT_INTERNAL_TOKEN = 't'.repeat(48); });
afterEach(() => {
  global.fetch = realFetch;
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

describe('assistantReply — arrêtée par la passerelle', () => {
  it('ferme la connexion : le service sait qu’on ne l’attend plus', async () => {
    const seen = { closed: (): void => undefined, asked: (): void => undefined };
    const closed = new Promise<void>((resolve) => { seen.closed = resolve; });
    const asked = new Promise<void>((resolve) => { seen.asked = resolve; });
    const server = createServer((request, response) => {
      response.on('close', seen.closed);
      request.resume().on('end', seen.asked);
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    const stopping = new AbortController();
    const answer = new AgentHttpClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`).assistantReply(INPUT, stopping.signal);
    const outcome = expect(answer).rejects.toBeInstanceOf(AgentUnavailableError);
    await asked;
    stopping.abort();
    await outcome;
    await closed;
    await new Promise((resolve) => { server.close(resolve); });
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
