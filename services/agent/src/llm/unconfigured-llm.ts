import type { LlmProvider } from './types';

/** Aucun fournisseur utilisable : la clé manque ou la configuration est illisible. */
export class LlmNotConfiguredError extends Error {
  constructor() {
    super('No LLM provider is configured');
    this.name = 'LlmNotConfiguredError';
  }
}

const unconfiguredLlm: LlmProvider = {
  name: 'not-configured',
  chat: () => Promise.reject(new LlmNotConfiguredError()),
};

/**
 * Le fournisseur du démarrage. Une clé absente ne doit pas arrêter le service : il démarre,
 * le signale, répond « pas configuré », et l'administration reste joignable. Sans cela, le
 * conteneur redémarre en boucle (#5643).
 */
export async function startingLlm(build: () => Promise<LlmProvider>, report: (error: unknown) => void): Promise<LlmProvider> {
  try {
    return await build();
  } catch (error) {
    report(error);
    return unconfiguredLlm;
  }
}
