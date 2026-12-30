/**
 * **DES VERROUS POUR LES DEUX CÔTÉS DE LA BOÎTE DE RÉCEPTION** (#26814).
 *
 * Le worker tient le verrou d'un partage tant qu'il le range, la page l'attend.
 * `bun test` n'a qu'un contexte : ce double sert les deux jumeaux, un tenant à
 * la fois par nom, dans l'ordre des demandes. Sous-ensemble strict : `request`
 * sans mode, avec ou sans `signal`.
 */
type Granted = () => unknown;
type Options = { readonly signal?: AbortSignal };

export function fakeLocks(): LockManager {
  const tails = new Map<string, Promise<unknown>>();
  const request = async (name: string, ...rest: readonly (Options | Granted)[]): Promise<unknown> => {
    const granted = rest.at(-1) as Granted;
    const signal = rest.length > 1 ? (rest[0] as Options).signal : undefined;
    const turn = tails.get(name) ?? Promise.resolve();
    const run = turn.then(() => (signal?.aborted === true ? Promise.reject(signal.reason) : granted()));
    tails.set(
      name,
      run.catch(() => undefined),
    );
    if (signal === undefined) return run;
    const left = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    return Promise.race([run, left]);
  };
  return { request } as unknown as LockManager;
}
