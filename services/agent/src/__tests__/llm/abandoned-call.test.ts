/**
 * #24284 — un appel que personne n'attend plus s'arrête vraiment, et tout appel servi se compte,
 * même quand il ne donne rien à montrer.
 */
process.env.DATABASE_URL = 'mongodb://mock';
process.env.OPENAI_API_KEY = 'mock-key';

const anthropicCreate = jest.fn();
const anthropicClient = jest.fn().mockImplementation(() => ({ messages: { create: anthropicCreate } }));
jest.mock('@anthropic-ai/sdk', () => ({ __esModule: true, default: anthropicClient }));
const openAiCreate = jest.fn();
const openAiClient = jest.fn().mockImplementation(() => ({ chat: { completions: { create: openAiCreate } } }));
jest.mock('openai', () => ({ __esModule: true, default: openAiClient }));

import { LlmBudgetGate } from '../../llm/budgeted-llm';
import { withRetry } from '../../llm/llm-retry';
import { createAnthropicProvider } from '../../llm/providers/anthropic-provider';
import { createOpenAiProvider } from '../../llm/providers/openai-provider';
import { LlmRefusalError, type LlmChatParams, type LlmChatResponse, type LlmProvider } from '../../llm/types';

const PARAMS: LlmChatParams = { messages: [{ role: 'user', content: 'x'.repeat(4000) }], maxTokens: 500 };
const OK: LlmChatResponse = { content: 'ok', usage: { inputTokens: 1, outputTokens: 1 }, model: 'claude-haiku-5-5', latencyMs: 1 };

/** Un fournisseur qui n'aboutit jamais seul : seul l'arrêt le fait finir. */
const endless = (): LlmProvider & { signals: (AbortSignal | undefined)[] } => {
  const signals: (AbortSignal | undefined)[] = [];
  return {
    name: 'endless',
    model: 'claude-haiku-5-5',
    signals,
    chat: ({ signal }) => {
      signals.push(signal);
      return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('Request was aborted.'))));
    },
  };
};

const gated = (inner: LlmProvider) => {
  const spent: number[] = [];
  const gate = new LlmBudgetGate(
    { canSpendLlm: async () => ({ allowed: true, spentUsd: 0 }), recordLlmSpend: async (usd: number) => { spent.push(usd); } } as never,
    { budgetUsd: async () => 10, maxConcurrentCalls: async () => 1 },
  );
  return { llm: gate.wrap(inner), spent };
};

describe('un appel abandonné', () => {
  beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it('s’arrête chez le fournisseur et ne se relance pas', async () => {
    const provider = endless();
    const caller = new AbortController();
    const asked = withRetry(provider, { maxRetries: 3, baseDelayMs: 1, timeoutMs: 5000 }).chat({ ...PARAMS, signal: caller.signal });
    caller.abort();
    await expect(asked).rejects.toThrow();
    expect(provider.signals).toHaveLength(1);
    expect(provider.signals[0]!.aborted).toBe(true);
  });

  it('ne repart pas après une attente entre deux essais', async () => {
    const caller = new AbortController();
    let calls = 0;
    const flaky: LlmProvider = { name: 'flaky', chat: async () => { calls += 1; throw Object.assign(new Error('overloaded'), { status: 529 }); } };
    const asked = withRetry(flaky, { maxRetries: 3, baseDelayMs: 60, timeoutMs: 5000 }).chat({ ...PARAMS, signal: caller.signal });
    setTimeout(() => caller.abort(), 10);
    await expect(asked).rejects.toThrow('overloaded');
    expect(calls).toBe(1);
  });

  it('au délai d’un essai, l’appel en cours s’arrête aussi chez le fournisseur', async () => {
    const provider = endless();
    await expect(withRetry(provider, { maxRetries: 0, baseDelayMs: 1, timeoutMs: 10 }).chat(PARAMS)).rejects.toThrow(/timed out/);
    expect(provider.signals[0]!.aborted).toBe(true);
  });

  it('se compte au plus cher qu’il a pu coûter, et rend sa place', async () => {
    const provider = endless();
    const { llm, spent } = gated(provider);
    const caller = new AbortController();
    const asked = llm.chat({ ...PARAMS, signal: caller.signal });
    setTimeout(() => caller.abort(), 5);
    await expect(asked).rejects.toThrow();
    expect(spent).toHaveLength(1);
    expect(spent[0]).toBeGreaterThan(0);
    expect(spent[0]).toBeLessThan(0.01);
  });

  it('abandonné avant son tour, il ne part pas et ne coûte rien', async () => {
    const provider = endless();
    const { llm, spent } = gated(provider);
    await expect(llm.chat({ ...PARAMS, signal: AbortSignal.abort() })).rejects.toThrow();
    expect(provider.signals).toHaveLength(0);
    expect(spent).toEqual([]);
  });
});

describe('une panne passagère du fournisseur se relance, une seule couche de relance', () => {
  beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['surcharge', Object.assign(new Error('529 {"type":"overloaded_error"}'), { status: 529 })],
    ['erreur du serveur', Object.assign(new Error('Internal server error'), { status: 500 })],
    ['connexion coupée', new Error('Connection error.')],
  ])('%s', async (_name, error) => {
    let calls = 0;
    const provider: LlmProvider = { name: 'p', chat: async () => { calls += 1; if (calls === 1) throw error; return OK; } };
    await expect(withRetry(provider, { maxRetries: 1, baseDelayMs: 1, timeoutMs: 500 }).chat(PARAMS)).resolves.toEqual(OK);
    expect(calls).toBe(2);
  });

  it('les clients des fournisseurs ne relancent pas d’eux-mêmes et reçoivent l’arrêt', async () => {
    const { signal } = new AbortController();
    anthropicCreate.mockResolvedValue({ model: 'm', usage: {}, stop_reason: 'end_turn', content: [{ type: 'text', text: 'a' }] });
    openAiCreate.mockResolvedValue({ model: 'm', usage: {}, choices: [{ message: { content: 'a' } }] });
    await createAnthropicProvider({ provider: 'anthropic', apiKey: 'k', model: 'm' }).chat({ ...PARAMS, signal });
    await createOpenAiProvider({ provider: 'openai', apiKey: 'k', model: 'm' }).chat({ ...PARAMS, signal });
    expect(anthropicClient.mock.calls.at(-1)![0]).toMatchObject({ maxRetries: 0 });
    expect(openAiClient.mock.calls.at(-1)![0]).toMatchObject({ maxRetries: 0 });
    expect(anthropicCreate.mock.calls.at(-1)![1]).toEqual({ signal });
    expect(openAiCreate.mock.calls.at(-1)![1]).toEqual({ signal });
  });
});

describe('un appel servi qui ne donne rien à montrer se compte quand même', () => {
  const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000 };
  const anthropic = () => createAnthropicProvider({ provider: 'anthropic', apiKey: 'k', model: 'claude-haiku-5-5' });

  it.each([
    ['un refus', { stop_reason: 'refusal', content: [] }],
    ['une réponse sans texte', { stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: '', signature: 's' }] }],
    ['une recherche suspendue', { stop_reason: 'pause_turn', content: [] }],
  ])('%s', async (_name, reply) => {
    anthropicCreate.mockResolvedValue({ model: 'claude-haiku-5-5', usage, ...reply });
    const { llm, spent } = gated(anthropic());
    await expect(llm.chat(PARAMS)).rejects.toThrow();
    expect(spent).toHaveLength(1);
    expect(spent[0]).toBeGreaterThan(0.5);
  });

  it('un refus reste un refus après la porte du budget', async () => {
    anthropicCreate.mockResolvedValue({ model: 'claude-haiku-5-5', usage, stop_reason: 'refusal', content: [] });
    await expect(gated(anthropic()).llm.chat(PARAMS)).rejects.toBeInstanceOf(LlmRefusalError);
  });
});
