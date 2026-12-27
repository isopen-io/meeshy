export type LlmRole = 'system' | 'user' | 'assistant';

export type LlmMessage = {
  role: LlmRole;
  content: string;
};

export type LlmTool = {
  type: 'web_search_preview';
  search_context_size?: 'low' | 'medium' | 'high';
};

export type LlmChatParams = {
  messages: LlmMessage[];
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
  tools?: LlmTool[];
  /** Arrête l'appel chez le fournisseur : plus personne n'attend la réponse. */
  signal?: AbortSignal;
};

export type LlmCitation = {
  url: string;
  title?: string;
};

export type LlmUsage = { inputTokens: number; outputTokens: number };

export type LlmChatResponse = {
  content: string;
  usage: LlmUsage;
  model: string;
  latencyMs: number;
  /** Pages web citées par la réponse (recherche web), dédupliquées, dans l'ordre. Absent hors recherche web. */
  citations?: readonly LlmCitation[];
};

export type LlmProvider = {
  readonly name: string;
  /** Le modèle demandé : il chiffre un appel qui n'a rendu aucun comptage. */
  readonly model?: string;
  /** L'adresse où CE fournisseur écrit, lue sur son client. Absente : inconnue. */
  readonly endpoint?: string;
  chat(params: LlmChatParams): Promise<LlmChatResponse>;
};

export type LlmProviderConfig = {
  provider: 'openai' | 'anthropic';
  apiKey: string;
  model: string;
  baseUrl?: string;
  maxTokens?: number;
  temperature?: number;
};

/** Un appel que le fournisseur a servi, donc facturé, sans rien donner à montrer. */
export class LlmBilledError extends Error {
  constructor(message: string, readonly billed: { readonly usage: LlmUsage; readonly model: string } | null) {
    super(message);
    this.name = 'LlmBilledError';
  }
}

/** Le modèle a décliné la demande (`stop_reason: 'refusal'`) : ni une panne, ni une réponse. */
export class LlmRefusalError extends LlmBilledError {
  constructor(detail?: string, billed: LlmBilledError['billed'] = null) {
    super(detail ? `The model declined the request (${detail})` : 'The model declined the request', billed);
    this.name = 'LlmRefusalError';
  }
}
