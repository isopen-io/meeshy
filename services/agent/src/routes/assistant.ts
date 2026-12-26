import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AgentSettingsSchema } from '@meeshy/shared/types/agent-assistant';
import { answerPrivately, type AssistantFailure } from '../assistant/reply';
import type { LlmProviderName } from '../llm/primary-llm';
import type { LlmProvider } from '../llm/types';
import { slidingWindowLimiter } from './internal-auth';

/**
 * La porte interne de l'assistant privé (#24284), ouverte à la seule passerelle
 * (`installInternalGuard`, posée sur l'instance racine).
 *
 * UN fournisseur, jamais de secours : basculer sur l'autre enverrait le texte à un second
 * sous-traitant, que la personne n'a pas accepté. La passerelle nomme celui de l'accord, et un
 * autre ne reçoit rien. Quand elle raccroche, l'appel au modèle s'arrête.
 *
 * 200 `{ text, model }` ; 400 échange invalide ; 409 `provider-changed` ; 422 `declined` ; 429 `rate-limited` ;
 * 503 `not-configured` | `budget-reached` | `llm-unavailable`. Le texte n'est jamais journalisé.
 */
export const ASSISTANT_RATE_LIMIT = { max: 300, windowMs: 60_000 } as const;
export const ASSISTANT_TURNS_MAX = 30;
export const ASSISTANT_TURN_MAX_LENGTH = 4000;

export type AssistantLlm = {
  readonly provider: LlmProviderName;
  readonly model: string;
  readonly llm: LlmProvider;
};

const bodySchema = z.strictObject({
  turns: z
    .array(z.strictObject({ role: z.enum(['user', 'assistant']), text: z.string().min(1).max(ASSISTANT_TURN_MAX_LENGTH) }))
    .min(1)
    .max(ASSISTANT_TURNS_MAX)
    .refine((turns) => turns[turns.length - 1]?.role === 'user', 'the last turn must be the person'),
  settings: AgentSettingsSchema,
  language: z.string().min(2).max(16),
  minor: z.boolean(),
  provider: z.enum(['openai', 'anthropic']),
});

const STATUS: Record<AssistantFailure, number> = {
  declined: 422,
  'budget-reached': 503,
  'llm-unavailable': 503,
};

export async function assistantRoutes(
  fastify: FastifyInstance,
  current: () => AssistantLlm | null,
  options: { readonly rateLimit?: { readonly max: number; readonly windowMs: number } } = {},
) {
  const limiter = slidingWindowLimiter(options.rateLimit ?? ASSISTANT_RATE_LIMIT);

  fastify.get('/api/agent/assistant/status', async () => {
    const assistant = current();
    return { success: true, data: { ready: assistant !== null, provider: assistant?.provider ?? null } };
  });

  fastify.post('/api/agent/assistant/reply', async (req, reply) => {
    const assistant = current();
    if (!assistant) return reply.status(503).send({ success: false, message: 'not-configured' });
    if (!limiter.take()) return reply.status(429).send({ success: false, message: 'rate-limited' });

    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ success: false, message: 'invalid-payload' });

    const { provider, ...exchange } = parsed.data;
    if (provider !== assistant.provider) return reply.status(409).send({ success: false, message: 'provider-changed' });

    const abandoned = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) abandoned.abort();
    });
    const startedAt = Date.now();
    const result = await answerPrivately(assistant.llm, { ...exchange, today: new Date().toISOString().slice(0, 10) }, abandoned.signal);
    req.log.info(
      { provider: assistant.provider, model: assistant.model, durationMs: Date.now() - startedAt, outcome: result.ok ? 'answered' : result.reason, ...(result.ok ? {} : { cause: result.cause }) },
      '[Assistant] reply',
    );

    if (!result.ok) return reply.status(STATUS[result.reason]).send({ success: false, message: result.reason });
    return { success: true, data: { text: result.text, model: result.model } };
  });
}
