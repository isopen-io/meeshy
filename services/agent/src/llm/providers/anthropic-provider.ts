import Anthropic from '@anthropic-ai/sdk';
import { LlmBilledError, LlmRefusalError, type LlmProvider, type LlmChatParams, type LlmChatResponse, type LlmCitation, type LlmProviderConfig, type LlmTool } from '../types';

const WEB_SEARCH_TOOL_TYPE = 'web_search_20250305';
const WEB_SEARCH_MAX_USES: Record<NonNullable<LlmTool['search_context_size']>, number> = {
  low: 2,
  medium: 5,
  high: 10,
};

/** Le raisonnement compte dans `max_tokens` : sans cette place, une réponse courte s'arrête avant son premier mot. */
const THINKING_HEADROOM_TOKENS = 2048;

type ContentBlock = { readonly type: string; readonly text?: unknown; readonly citations?: unknown };

/** `effort` n'existe qu'à partir de Claude 4.6 (Haiku : 5.5) ; il est refusé en 400 avant. */
const supportsEffort = (model: string): boolean => /^claude-(?:(?:opus|sonnet)-4-[6-9](?!\d)|(?:[a-z]+)-[5-9](?!\d))/.test(model);

function webSearchTools(tools: readonly LlmTool[] | undefined): Anthropic.WebSearchTool20250305[] | undefined {
  const search = tools?.find((tool) => tool.type === 'web_search_preview');
  if (!search) return undefined;
  return [
    {
      type: WEB_SEARCH_TOOL_TYPE,
      name: 'web_search',
      max_uses: WEB_SEARCH_MAX_USES[search.search_context_size ?? 'medium'],
    },
  ];
}

/**
 * La réponse finale suit le dernier résultat de recherche : le texte d'avant
 * (« je vais chercher… ») est un préambule de l'outil, pas le message.
 */
function answerBlocks(content: readonly ContentBlock[]): ContentBlock[] {
  const lastSearch = content.map((block) => block.type).lastIndexOf('web_search_tool_result');
  return content.slice(lastSearch + 1).filter((block) => block.type === 'text');
}

function answerText(blocks: readonly ContentBlock[]): string {
  return blocks
    .map((block) => block.text)
    .filter((text): text is string => typeof text === 'string')
    .join('')
    .trim();
}

/**
 * Les citations `web_search_result_location` nomment les pages lues par la
 * recherche web : la seule source SÛRE d'une URL d'article (#6192, #6199).
 */
function extractCitations(blocks: readonly ContentBlock[]): LlmCitation[] {
  const seen = new Set<string>();
  return blocks
    .flatMap((block) => (Array.isArray(block.citations) ? (block.citations as Array<Record<string, unknown>>) : []))
    .filter((citation) => citation.type === 'web_search_result_location' && typeof citation.url === 'string')
    .filter((citation) => {
      const url = citation.url as string;
      if (seen.has(url)) return false;
      seen.add(url);
      return true;
    })
    .map((citation) => ({
      url: citation.url as string,
      ...(typeof citation.title === 'string' ? { title: citation.title } : {}),
    }));
}

export function createAnthropicProvider(config: LlmProviderConfig): LlmProvider {
  const client = new Anthropic({ apiKey: config.apiKey, maxRetries: 0 });
  return {
    name: 'anthropic',
    model: config.model,
    endpoint: client.baseURL,

    async chat(params: LlmChatParams): Promise<LlmChatResponse> {
      const startTime = Date.now();

      const messages = params.messages
        .filter((msg) => msg.role !== 'system')
        .map((msg) => ({
          role: msg.role as 'user' | 'assistant',
          content: msg.content,
        }));

      const tools = webSearchTools(params.tools);

      const maxTokens = params.maxTokens ?? config.maxTokens ?? 1024;
      const effort = supportsEffort(config.model);

      const response = await client.messages.create({
        model: config.model,
        max_tokens: effort ? maxTokens + THINKING_HEADROOM_TOKENS : maxTokens,
        messages,
        ...(params.systemPrompt ? { system: params.systemPrompt } : {}),
        ...(effort ? { output_config: { effort: 'low' as const } } : {}),
        ...(tools ? { tools } : {}),
      }, { signal: params.signal });

      const usage = { inputTokens: response.usage?.input_tokens ?? 0, outputTokens: response.usage?.output_tokens ?? 0 };
      const billed = { usage, model: response.model ?? config.model };
      if (response.stop_reason === 'refusal') throw new LlmRefusalError(undefined, billed);
      if (response.stop_reason === 'pause_turn') {
        throw new LlmBilledError('Anthropic web search paused (pause_turn): no final answer to serve', billed);
      }

      const content: readonly ContentBlock[] = response.content ?? [];
      const blocks = tools ? answerBlocks(content) : content.filter((block) => block.type === 'text');
      const text = answerText(blocks);
      if (!text) throw new LlmBilledError(`Anthropic returned no text (stop_reason: ${response.stop_reason ?? 'unknown'})`, billed);
      const citations = tools ? extractCitations(blocks) : [];

      return {
        content: text,
        ...billed,
        latencyMs: Date.now() - startTime,
        ...(citations.length > 0 ? { citations } : {}),
      };
    },
  };
}
