import { safeLocalStorage, type SafeStorage } from '../storage';

/**
 * LA LANGUE QU'UNE CONVERSATION RETIENT (#26727) — la dernière langue écrite là, par compte, sur l'appareil. Un code de
 * langue, jamais un texte. Les conversations les plus récentes en dernier, la liste est bornée. Un stockage qui refuse
 * d'écrire tient pour la séance ; la déconnexion efface la clé (`purgeAccountLocalData`).
 */
export type ComposeLanguageMemory = {
  readonly languageOf: (scope: string, conversationId: string) => string | null;
  readonly remember: (scope: string, conversationId: string, language: string) => void;
};

/** Ce que le composeur d'UNE conversation lit à l'ouverture et écrit à l'envoi. */
export type ComposeLanguageMemoryPort = {
  readonly read: () => string | null;
  readonly write: (language: string) => void;
};

export const COMPOSE_LANGUAGE_MEMORY_CAP = 1000;

/** `scope` : `u_<compte>` (`readingModeScopeOf`). */
export const composeLanguageStorageKey = (scope: string): string => `meeshy.compose-language.${scope}`;

type Entry = readonly [conversationId: string, language: string];

const isEntry = (value: unknown): value is Entry =>
  Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'string';

export function composeLanguageMemory(storage: SafeStorage = safeLocalStorage()): ComposeLanguageMemory {
  const session = new Map<string, string>();
  const sessionKey = (scope: string, conversationId: string): string => `${scope}|${conversationId}`;

  const read = (scope: string): readonly Entry[] => {
    try {
      const parsed: unknown = JSON.parse(storage.getItem(composeLanguageStorageKey(scope)) ?? '[]');
      return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
    } catch {
      return [];
    }
  };

  return {
    languageOf: (scope, conversationId) =>
      session.get(sessionKey(scope, conversationId)) ?? read(scope).find(([id]) => id === conversationId)?.[1] ?? null,
    remember: (scope, conversationId, language) => {
      session.set(sessionKey(scope, conversationId), language);
      const next = [...read(scope).filter(([id]) => id !== conversationId), [conversationId, language] as const].slice(-COMPOSE_LANGUAGE_MEMORY_CAP);
      try {
        storage.setItem(composeLanguageStorageKey(scope), JSON.stringify(next));
      } catch {
        return;
      }
    },
  };
}

export const composeLanguagePort = (memory: ComposeLanguageMemory, scope: string, conversationId: string): ComposeLanguageMemoryPort => ({
  read: () => memory.languageOf(scope, conversationId),
  write: (language) => memory.remember(scope, conversationId, language),
});

let shared: ComposeLanguageMemory | null = null;

/** La mémoire de l'appareil, créée au premier usage (jamais à l'import). */
export function deviceComposeLanguageMemory(): ComposeLanguageMemory {
  shared ??= composeLanguageMemory();
  return shared;
}
