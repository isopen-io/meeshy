type Rate = { readonly input: number; readonly output: number };

const MODEL_RATES: Record<string, Rate> = {
  'gpt-4o-mini': { input: 0.15, output: 0.60 },
  'gpt-4o': { input: 2.50, output: 10.00 },
  'gpt-4.1-mini': { input: 0.40, output: 1.60 },
  'gpt-4.1': { input: 2.00, output: 8.00 },
  'claude-sonnet-4-20250514': { input: 3.00, output: 15.00 },
  'claude-sonnet-5-6': { input: 2.00, output: 10.00 },
  'claude-sonnet-5-5': { input: 2.00, output: 10.00 },
  'claude-opus-5-6': { input: 4.00, output: 20.00 },
  'claude-opus-5-5': { input: 4.00, output: 20.00 },
  'claude-haiku-5-5': { input: 0.10, output: 0.50 },
  'claude-haiku-4-20250514': { input: 0.80, output: 4.00 },
};

/** Haiku 5.5 a deux tarifs, choisis par la longueur de la demande. */
const LONG_PROMPT_TOKENS = 100_000;
const LONG_PROMPT_RATES: Record<string, Rate> = {
  'claude-haiku-5-5': { input: 0.50, output: 2.50 },
};

// Modèle inconnu : tarif du plus cher des modèles courants (Claude Opus), jamais sous-estimé (#10287).
const FALLBACK_RATE = { input: 15.00, output: 75.00 };

const rateIn = (rates: Record<string, Rate>, model: string): Rate | undefined =>
  rates[model] ?? Object.entries(rates).find(([key]) => model.startsWith(key))?.[1];

function findRate(model: string, inputTokens: number): Rate {
  const longPrompt = inputTokens > LONG_PROMPT_TOKENS ? rateIn(LONG_PROMPT_RATES, model) : undefined;
  return longPrompt ?? rateIn(MODEL_RATES, model) ?? FALLBACK_RATE;
}

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  if (inputTokens === 0 && outputTokens === 0) return 0;
  const rate = findRate(model, inputTokens);
  return (inputTokens * rate.input + outputTokens * rate.output) / 1_000_000;
}
