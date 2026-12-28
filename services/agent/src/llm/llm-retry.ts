import { LlmBilledError, type LlmProvider, type LlmChatParams, type LlmChatResponse } from './types';
import { env } from '../env';

type RetryConfig = {
  maxRetries: number;
  baseDelayMs: number;
  timeoutMs: number;
  webSearchTimeoutMs: number;
};

const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: env.LLM_MAX_RETRIES,
  baseDelayMs: env.LLM_BASE_DELAY_MS,
  timeoutMs: env.LLM_TIMEOUT_MS,
  webSearchTimeoutMs: env.LLM_WEB_SEARCH_TIMEOUT_MS,
};

function usesWebSearch(params: LlmChatParams): boolean {
  return (params.tools?.length ?? 0) > 0;
}

/** Attend `ms`, ou moins si l'appelant s'en va. */
function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
    if (signal?.aborted) done();
  });
}

const httpStatus = (error: Error): number | null => ('status' in error && typeof error.status === 'number' ? error.status : null);

function isRetryableError(error: unknown): boolean {
  if (error instanceof LlmBilledError) return false;
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    const status = httpStatus(error);
    if (msg.includes('insufficient_quota') || msg.includes('billing') || msg.includes('exceeded your current quota')) return false;
    if (status !== null && (status >= 500 || status === 408)) return true;
    if (msg.includes('rate limit') || msg.includes('429') || msg.includes('too many requests')) return true;
    if (msg.includes('timeout') || msg.includes('timed out') || msg.includes('econnreset')) return true;
    if (msg.includes('502') || msg.includes('503') || msg.includes('504')) return true;
    if (msg.includes('overloaded') || msg.includes('connection error')) return true;
    if (msg.includes('network') || msg.includes('fetch failed') || msg.includes('enotfound')) return true;
  }
  return false;
}

async function chatWithTimeout(
  provider: LlmProvider,
  params: LlmChatParams,
  timeoutMs: number,
): Promise<LlmChatResponse> {
  const attempt = new AbortController();
  const caller = params.signal;
  return new Promise<LlmChatResponse>((resolve, reject) => {
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      caller?.removeEventListener('abort', leave);
      finish();
    };
    const stop = (reason: Error) => {
      settle(() => reject(reason));
      attempt.abort(reason);
    };
    const leave = () => stop(new Error('LLM call abandoned: nobody is waiting for it'));
    const timer = setTimeout(() => stop(new Error(`LLM call timed out after ${timeoutMs}ms`)), timeoutMs);
    if (caller?.aborted) return leave();
    caller?.addEventListener('abort', leave);

    provider.chat({ ...params, signal: attempt.signal }).then(
      (result) => settle(() => resolve(result)),
      (error) => settle(() => reject(error)),
    );
  });
}

export function withRetry(provider: LlmProvider, config?: Partial<RetryConfig>): LlmProvider {
  const { maxRetries, baseDelayMs, timeoutMs, webSearchTimeoutMs } = { ...DEFAULT_RETRY_CONFIG, ...config };

  async function attemptWithRetries(params: LlmChatParams, callTimeoutMs: number): Promise<LlmChatResponse> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await chatWithTimeout(provider, params, callTimeoutMs);
      } catch (error) {
        lastError = error;
        if (attempt < maxRetries && !params.signal?.aborted && isRetryableError(error)) {
          const delay = baseDelayMs * Math.pow(2, attempt) * (0.8 + Math.random() * 0.4);
          console.warn(`[LLM] Retry ${attempt + 1}/${maxRetries} after ${Math.round(delay)}ms: ${error instanceof Error ? error.message : 'unknown'}`);
          await pause(delay, params.signal);
          if (!params.signal?.aborted) continue;
        }
        break;
      }
    }
    throw lastError;
  }

  return {
    name: provider.name,
    model: provider.model,
    async chat(params: LlmChatParams): Promise<LlmChatResponse> {
      const webSearch = usesWebSearch(params);
      try {
        return await attemptWithRetries(params, webSearch ? webSearchTimeoutMs : timeoutMs);
      } catch (error) {
        if (!webSearch || params.signal?.aborted) throw error;
        console.warn(`[LLM] Web search exhausted (${error instanceof Error ? error.message : 'unknown'}); degrading to a tool-free retry`);
        const { tools: _tools, ...toolFree } = params;
        return attemptWithRetries(toolFree, timeoutMs);
      }
    },
  };
}
