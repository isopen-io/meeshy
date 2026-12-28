import type { LlmProviderName } from '../llm/primary-llm';
import type { LlmProvider } from '../llm/types';

export type AssistantLlm = {
  readonly provider: LlmProviderName;
  readonly model: string;
  readonly llm: LlmProvider;
};

const HOSTS: Record<LlmProviderName, readonly string[]> = {
  openai: ['api.openai.com', 'eu.api.openai.com'],
  anthropic: ['api.anthropic.com'],
};

/**
 * La personne a accepté un fournisseur NOMMÉ (#24284). Une adresse posée ailleurs (`baseUrl` de l'administration, variable
 * d'environnement du SDK) remettrait son texte à un autre sous le même nom : l'assistant se ferme alors. L'adresse se lit
 * sur le client qui écrira, jamais sur la configuration.
 */
export function privateAssistant(assistant: AssistantLlm): AssistantLlm | null {
  const { endpoint } = assistant.llm;
  if (!endpoint || !URL.canParse(endpoint)) return null;
  const { protocol, host } = new URL(endpoint);
  return protocol === 'https:' && HOSTS[assistant.provider].includes(host) ? assistant : null;
}
