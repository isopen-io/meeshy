const WAIT_FOR_WRITES_MS = 4_000;

/**
 * Retient chaque écriture jusqu'à `release()`, pour compter combien partent ENSEMBLE.
 * Remplace une limite en millisecondes : sous des doubles, elle ne mesure que la charge de la machine.
 */
export function holdWrites<Args, Row>(write: (args: Args) => Row) {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let started = 0;

  return {
    write: async (args: Args): Promise<Row> => {
      started += 1;
      await gate;
      return write(args);
    },
    /** Rend le nombre d'écritures parties sans qu'aucune n'ait abouti : `expected` si elles partent ensemble. */
    startedTogether: async (expected: number): Promise<number> => {
      const deadline = Date.now() + WAIT_FOR_WRITES_MS;
      while (started < expected && Date.now() < deadline) await new Promise((resolve) => setImmediate(resolve));
      return started;
    },
    release: () => open(),
  };
}
