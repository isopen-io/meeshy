import { resolvePrimaryLlm } from '../../llm/primary-llm';

const env = {
  LLM_PROVIDER: 'openai' as const,
  OPENAI_API_KEY: 'sk-openai',
  OPENAI_MODEL: 'gpt-4o-mini',
  ANTHROPIC_API_KEY: 'sk-ant',
  ANTHROPIC_MODEL: 'claude-haiku-5-5',
};

describe('le fournisseur choisi par l’administration', () => {
  it('l’onglet LLM prime sur la configuration globale, qui prime sur l’environnement', () => {
    const globalConfig = { defaultProvider: 'openai', defaultModel: 'gpt-4.1' };
    expect(resolvePrimaryLlm({ llmConfig: { provider: 'anthropic', model: 'claude-haiku-5-5' }, globalConfig, env })).toMatchObject({ provider: 'anthropic', model: 'claude-haiku-5-5', apiKey: 'sk-ant' });
    expect(resolvePrimaryLlm({ llmConfig: null, globalConfig, env })).toMatchObject({ provider: 'openai', model: 'gpt-4.1', apiKey: 'sk-openai' });
    expect(resolvePrimaryLlm({ llmConfig: null, globalConfig: null, env })).toMatchObject({ provider: 'openai', model: 'gpt-4o-mini' });
  });

  it('dit que la clé manque au lieu de passer à l’autre fournisseur', () => {
    expect(resolvePrimaryLlm({ llmConfig: null, globalConfig: { defaultProvider: 'anthropic', defaultModel: null }, env: { ...env, ANTHROPIC_API_KEY: '' } })).toMatchObject({
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
      apiKey: null,
    });
  });

  it('un fournisseur inconnu en base retombe sur celui de l’environnement', () => {
    expect(resolvePrimaryLlm({ llmConfig: { provider: 'mistral', model: 'x' }, globalConfig: null, env })).toMatchObject({ provider: 'openai', model: 'gpt-4o-mini' });
  });
});
