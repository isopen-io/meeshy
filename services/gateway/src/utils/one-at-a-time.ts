type PassLogger = { warn(message: string): void; error(message: string, error?: unknown): void };

/**
 * Une passe de fond qui dure plus que son intervalle n'en laisse pas partir une
 * seconde sur les mêmes lignes (#26468). La suivante reprend au battement d'après.
 * Ne lève ni ne rejette : l'échec se journalise.
 */
export function oneAtATime({ name, run, logger }: {
  readonly name: string;
  readonly run: () => unknown;
  readonly logger: PassLogger;
}): () => void {
  const state = { busy: false };
  const pass = async (): Promise<void> => {
    try {
      await run();
    } catch (error) {
      logger.error(`${name} failed`, error);
    } finally {
      state.busy = false;
    }
  };
  return () => {
    if (state.busy) {
      logger.warn(`${name}: the previous pass is still running, this one is skipped`);
      return;
    }
    state.busy = true;
    void pass().catch(() => undefined);
  };
}
