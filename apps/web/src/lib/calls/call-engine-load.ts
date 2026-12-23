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

/**
 * **UN GESTE D'APPEL PART TOUJOURS OU DIT SON ÉCHEC** (`failCall` d'iOS) : `prime` dans le geste (un contexte audio ne
 * démarre qu'à l'intérieur d'un clic), puis le moteur ; s'il ne vient pas, `fail` reçoit de quoi REJOUER le geste. Un
 * geste dont le moteur vient fait `recovered` AVANT de composer : un échec dit plus tôt ne reste pas affiché par-dessus
 * l'appel qui part.
 */
export function gestureRunner<E>(env: {
  readonly load: () => Promise<E>;
  readonly prime: () => void;
  readonly fail: (retry: () => void) => void;
  readonly recovered: () => void;
}): (fn: (engine: E) => unknown) => void {
  const run = (fn: (engine: E) => unknown): void => {
    env.prime();
    void env.load().then(
      (engine) => {
        env.recovered();
        return fn(engine);
      },
      () => env.fail(() => run(fn)),
    );
  };
  return run;
}
