type PassLogger = { warn(message: string): void; error(message: string, error?: unknown): void };

/** Aucune passe de fond ne dure une heure en marche normale. */
const STUCK_AFTER_MS = 60 * 60 * 1000;

/**
 * Une passe de fond qui dure plus que son intervalle n'en laisse pas partir une
 * seconde sur les mêmes lignes (#26468). La suivante reprend au battement d'après.
 * Ne lève ni ne rejette : l'échec se journalise.
 *
 * Une passe qui ne rend jamais la main garde sa place : rien ne sait l'annuler, et
 * la rendre laisserait deux passes se chevaucher. Le blocage se dit en erreur (#26558).
 */
export function oneAtATime({ name, run, logger }: {
  readonly name: string;
  readonly run: () => unknown;
  readonly logger: PassLogger;
}): () => void {
  const state: { since: number | null } = { since: null };
  const pass = async (): Promise<void> => {
    try {
      await run();
    } catch (error) {
      logger.error(`${name} failed`, error);
    } finally {
      state.since = null;
    }
  };
  return () => {
    if (state.since !== null) {
      const ranForMs = Date.now() - state.since;
      if (ranForMs < STUCK_AFTER_MS) logger.warn(`${name}: the previous pass is still running, this one is skipped`);
      else logger.error(`${name}: the same pass has been running for ${Math.round(ranForMs / 60_000)} min, nothing else runs under this name until it ends or the gateway restarts`);
      return;
    }
    state.since = Date.now();
    void pass().catch(() => undefined);
  };
}
