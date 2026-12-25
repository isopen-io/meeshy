const WRITE_CONFLICT = 'P2034';
const JITTER_MS = 50;

const isWriteConflict = (error: unknown): boolean => (error as { readonly code?: unknown } | null)?.code === WRITE_CONFLICT;

/** Rejoue une transaction que MongoDB a annulée sur un conflit d'écriture (P2034) : elle n'a rien écrit. Cinq essais en moins d'une seconde ; toute autre erreur remonte. */
export async function withRetry<T>(operation: () => Promise<T>, maxRetries = 5, baseDelayMs = 50): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (!isWriteConflict(error) || attempt >= maxRetries) throw error;
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * 2 ** (attempt - 1) + Math.random() * JITTER_MS));
    }
  }
}
