import Fastify from 'fastify';
import { AGENT_SETTINGS_DEFAULTS } from '@meeshy/shared/types/agent-assistant';
import type { AssistantLlm } from '../../assistant/destination';
import { assistantRoutes } from '../../routes/assistant';
import { LlmBudgetExceededError } from '../../llm/budgeted-llm';
import { LlmRefusalError, type LlmChatParams } from '../../llm/types';

const URL = '/api/agent/assistant/reply';

const body = {
  turns: [{ role: 'user', text: 'Que veut dire « jambo » ?' }],
  settings: AGENT_SETTINGS_DEFAULTS,
  language: 'fr',
  minor: false,
  provider: 'anthropic',
};

function assistantWith(chat: (params: LlmChatParams) => Promise<unknown>, provider: 'openai' | 'anthropic' = 'anthropic') {
  const spy = jest.fn(chat);
  const current: AssistantLlm = { provider, model: 'm', llm: { name: provider, chat: spy as never } };
  return { spy, current };
}

const answers = async () => ({ content: '  Bonjour, en swahili.  ', usage: { inputTokens: 1, outputTokens: 1 }, model: 'm', latencyMs: 1 });

async function post(current: AssistantLlm | null, payload: unknown = body, limit = { max: 100, windowMs: 60_000 }) {
  const app = Fastify();
  await app.register((instance) => assistantRoutes(instance, () => current, { rateLimit: limit }));
  const response = await app.inject({ method: 'POST', url: URL, payload: payload as object });
  await app.close();
  return response;
}

describe('POST /api/agent/assistant/reply', () => {
  it('rend le texte du modèle, et rien d’autre', async () => {
    const { current } = assistantWith(answers);
    const response = await post(current);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, data: { text: 'Bonjour, en swahili.', model: 'm' } });
  });

  it('le modèle sait qu’il est une IA et ne reçoit jamais la permission de le nier', async () => {
    const { current, spy } = assistantWith(answers);
    await post(current);
    const system = spy.mock.calls[0]![0].systemPrompt!;
    expect(system).toMatch(/You are an AI/);
    expect(system).toMatch(/[Nn]ever (claim|say|pretend)/);
  });

  it('les réglages arrivent comme des préférences encadrées, sur une ligne', async () => {
    const { current, spy } = assistantWith(answers);
    await post(current, { ...body, settings: { tone: 'funny', length: 'long', language: null, interests: ['cuisine "togolaise"'], avoid: ['politique'] } });
    const params = spy.mock.calls[0]![0];
    expect(params.systemPrompt).toContain(JSON.stringify(['cuisine "togolaise"']));
    expect(params.systemPrompt).toContain(JSON.stringify(['politique']));
    expect(params.maxTokens).toBeGreaterThan(1000);
  });

  it('un compte de 13 à 17 ans reçoit la consigne qui le protège, un adulte non', async () => {
    const adult = assistantWith(answers);
    const teen = assistantWith(answers);
    await post(adult.current);
    await post(teen.current, { ...body, minor: true });
    expect(teen.spy.mock.calls[0]![0].systemPrompt).toMatch(/between 13 and 17/);
    expect(adult.spy.mock.calls[0]![0].systemPrompt).not.toMatch(/between 13 and 17/);
  });

  it('nomme chaque panne pour que la passerelle la dise', async () => {
    const outcomes = await Promise.all([
      post(null),
      post(assistantWith(async () => { throw new LlmBudgetExceededError(10, 10); }).current),
      post(assistantWith(async () => { throw new LlmRefusalError('general_harms'); }).current),
      post(assistantWith(async () => { throw new Error('boom'); }).current),
      post(assistantWith(async () => ({ content: '   ', usage: {}, model: 'm', latencyMs: 1 })).current),
    ]);
    expect(outcomes.map((r) => [r.statusCode, r.json().message])).toEqual([
      [503, 'not-configured'],
      [503, 'budget-reached'],
      [422, 'declined'],
      [503, 'llm-unavailable'],
      [503, 'llm-unavailable'],
    ]);
  });

  it('refuse un échange qui ne finit pas par la personne, ou trop long', async () => {
    const { current, spy } = assistantWith(answers);
    const turn = { role: 'user', text: 'x' };
    const refused = await Promise.all([
      post(current, { ...body, turns: [] }),
      post(current, { ...body, turns: [turn, { role: 'assistant', text: 'y' }] }),
      post(current, { ...body, turns: [{ role: 'user', text: 'x'.repeat(4001) }] }),
      post(current, { ...body, turns: Array.from({ length: 31 }, () => turn) }),
      post(current, { ...body, userId: 'u1' }),
    ]);
    expect(refused.map((r) => r.statusCode)).toEqual([400, 400, 400, 400, 400]);
    expect(spy).not.toHaveBeenCalled();
  });

  it('borne le débit', async () => {
    const { current } = assistantWith(answers);
    expect((await post(current, body, { max: 0, windowMs: 1000 })).statusCode).toBe(429);
  });
});

describe('GET /api/agent/assistant/status', () => {
  it('dit le fournisseur en service, ou qu’il n’y en a pas', async () => {
    const read = async (current: AssistantLlm | null) => {
      const app = Fastify();
      await app.register((instance) => assistantRoutes(instance, () => current));
      const response = await app.inject({ method: 'GET', url: '/api/agent/assistant/status' });
      await app.close();
      return response.json().data;
    };
    expect(await read(assistantWith(answers).current)).toEqual({ ready: true, provider: 'anthropic' });
    expect(await read(null)).toEqual({ ready: false, provider: null });
  });

  it('un autre fournisseur que celui que la personne a accepté : rien ne part', async () => {
    const { current, spy } = assistantWith(answers, 'openai');
    const response = await post(current);
    expect([response.statusCode, response.json().message]).toEqual([409, 'provider-changed']);
    expect(spy).not.toHaveBeenCalled();
  });

  it('la passerelle n’attend plus : l’appel au modèle s’arrête', async () => {
    let stopped: () => void = () => undefined;
    const wasStopped = new Promise<void>((resolve) => { stopped = resolve; });
    let started: () => void = () => undefined;
    const hasStarted = new Promise<void>((resolve) => { started = resolve; });
    const { current } = assistantWith(({ signal }) => new Promise((_resolve, reject) => {
      started();
      signal!.addEventListener('abort', () => { stopped(); reject(new Error('aborted')); });
    }));
    const app = Fastify();
    await app.register((instance) => assistantRoutes(instance, () => current));
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const caller = new AbortController();
    const asked = fetch(`${address}${URL}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: caller.signal,
    }).catch(() => null);
    await hasStarted;
    caller.abort();
    await wasStopped;
    await asked;
    await app.close();
  });

  it('une panne se journalise par son nom et son code, jamais par son texte', async () => {
    const lines: string[] = [];
    const app = Fastify({ logger: { level: 'info', stream: { write: (line: string) => { lines.push(line); } } } });
    const failure = Object.assign(new Error('400 le texte secret de la personne'), { name: 'BadRequestError', status: 400 });
    const { current } = assistantWith(async () => { throw failure; });
    await app.register((instance) => assistantRoutes(instance, () => current));
    await app.inject({ method: 'POST', url: URL, payload: body });
    await app.close();
    const logged = lines.join('');
    expect(logged).toContain('BadRequestError 400');
    expect(logged).not.toContain('secret');
    expect(logged).not.toContain('jambo');
  });
});
