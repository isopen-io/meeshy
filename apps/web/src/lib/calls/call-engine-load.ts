/**
 * **UN CHARGEMENT RATÉ NE CONDAMNE PAS LE SUIVANT** — le moteur d'appel (`engine.ts`) n'arrive qu'après un `import()` :
 * un déploiement ou une coupure brève le fait échouer, et la promesse rejetée gardée pour toujours rendait « Appeler »
 * muet et un appel entrant sans sonnerie jusqu'au rechargement. Le chargeur oublie son échec, comme `once` de
 * `preloaded-view.ts` : le geste suivant retente un `import()` neuf. Sur iOS le moteur est dans le binaire, un geste part
 * toujours ou dit son échec (`CallOutgoingDial.swift` › `failCall`).
 */
export function createEngineLoader<T>(load: () => Promise<T>): () => Promise<T> {
  const memo: { pending: Promise<T> | null } = { pending: null };
  return () => {
    memo.pending ??= load().catch((error: unknown) => {
      memo.pending = null;
      throw error;
    });
    return memo.pending;
  };
}
