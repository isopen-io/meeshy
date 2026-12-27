/**
 * LE MÊME RÉGLAGE ÉCRIT DEUX FOIS VITE (#26428) — chaque écriture attend la réponse de celle qui la précède sur les
 * mêmes clés : la passerelle finit toujours sur le dernier choix, et la réponse d'un geste dépassé ne remontre rien.
 */
export type WriteTurn<Confirmed extends object> = {
  /** `null` quand rien ne précède ; sinon ce que les écritures d'avant ont laissé chez la passerelle. */
  readonly before: Promise<Partial<Confirmed>> | null;
  /** Les clés de ce geste qu'aucun geste plus récent n'a reprises. */
  readonly stillMine: () => readonly string[];
  readonly end: (confirmed: Partial<Confirmed>) => void;
};

type Taken = { readonly over: Promise<object> };
const taken = new WeakMap<object, Map<string, Taken>>();

export function takeWriteTurn<Confirmed extends object>(scope: object, keys: readonly string[]): WriteTurn<Confirmed> {
  const latest = taken.get(scope) ?? new Map<string, Taken>();
  taken.set(scope, latest);
  const previous = [...new Set(keys.flatMap((key) => latest.get(key) ?? []))];
  let settle: (confirmed: object) => void = () => undefined;
  const mine: Taken = { over: new Promise((resolve) => (settle = resolve)) };
  keys.forEach((key) => latest.set(key, mine));
  const stillMine = () => keys.filter((key) => latest.get(key) === mine);
  return {
    before: previous.length === 0 ? null : Promise.all(previous.map((turn) => turn.over)).then((left) => Object.assign({}, ...left) as Partial<Confirmed>),
    stillMine,
    end: (confirmed) => {
      stillMine().forEach((key) => latest.delete(key));
      settle(confirmed);
    },
  };
}
