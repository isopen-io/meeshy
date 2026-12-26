import type { Env } from '../env';

export type LlmProviderName = 'openai' | 'anthropic';

type LlmEnv = Pick<Env, 'LLM_PROVIDER' | 'OPENAI_API_KEY' | 'OPENAI_MODEL' | 'ANTHROPIC_API_KEY' | 'ANTHROPIC_MODEL'>;

export type PrimaryLlm = {
  readonly provider: LlmProviderName;
  readonly model: string;
  /** `null` : la clé de CE fournisseur manque. On ne passe jamais à l'autre en silence. */
  readonly apiKey: string | null;
};

const isProviderName = (value: unknown): value is LlmProviderName => value === 'openai' || value === 'anthropic';

/** Onglet LLM de l'administration, puis configuration globale, puis environnement. */
export function resolvePrimaryLlm(sources: {
  readonly llmConfig: { readonly provider?: unknown; readonly model?: unknown } | null;
  readonly globalConfig: { readonly defaultProvider?: unknown; readonly defaultModel?: unknown } | null;
  readonly env: LlmEnv;
}): PrimaryLlm {
  const { llmConfig, globalConfig, env } = sources;
  const chosen = [
    { provider: llmConfig?.provider, model: llmConfig?.model },
    { provider: globalConfig?.defaultProvider, model: globalConfig?.defaultModel },
  ].find((source) => isProviderName(source.provider));

  const provider = isProviderName(chosen?.provider) ? chosen.provider : env.LLM_PROVIDER;
  const defaults = provider === 'openai'
    ? { model: env.OPENAI_MODEL, apiKey: env.OPENAI_API_KEY }
    : { model: env.ANTHROPIC_MODEL, apiKey: env.ANTHROPIC_API_KEY };

  return {
    provider,
    model: typeof chosen?.model === 'string' && chosen.model ? chosen.model : defaults.model,
    apiKey: defaults.apiKey || null,
  };
}
