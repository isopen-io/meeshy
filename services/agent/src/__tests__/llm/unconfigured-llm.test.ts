import { LlmNotConfiguredError, startingLlm } from '../../llm/unconfigured-llm';
import type { LlmProvider } from '../../llm/types';

const working: LlmProvider = {
  name: 'anthropic',
  chat: async () => ({ content: 'ok', usage: { inputTokens: 1, outputTokens: 1 }, model: 'm', latencyMs: 1 }),
};

describe('le service démarre même sans clé de modèle (#24284)', () => {
  it('rend le fournisseur construit, sans rien signaler', async () => {
    const report = jest.fn();
    await expect(startingLlm(async () => working, report)).resolves.toBe(working);
    expect(report).not.toHaveBeenCalled();
  });

  it('une construction qui échoue ne lève pas : elle se signale, et tout appel au modèle est refusé', async () => {
    const report = jest.fn();
    const cause = new Error('Missing API key for LLM provider "anthropic"');
    const llm = await startingLlm(async () => { throw cause; }, report);

    expect(report).toHaveBeenCalledWith(cause);
    expect(llm.name).toBe('not-configured');
    await expect(llm.chat({ messages: [{ role: 'user', content: 'bonjour' }] })).rejects.toBeInstanceOf(LlmNotConfiguredError);
  });
});
