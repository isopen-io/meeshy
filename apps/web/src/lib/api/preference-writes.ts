/**
 * UNE RELECTURE DES RÉGLAGES NE DOUBLE JAMAIS UN GESTE EN VOL (#4209).
 *
 * La reconnexion, la diffusion `user:preferences-updated` et le retour au
 * premier plan relisent les réglages du compte. Partie pendant un `PATCH`, une
 * telle lecture peut rendre la valeur d'AVANT et défaire à l'écran le geste que
 * l'on vient de faire. Plutôt que de retenir chaque déclencheur, la lecture
 * elle-même attend la fin des écritures : elle part ensuite, et rend l'état vrai.
 *
 * Le registre est par client de requêtes et par projection
 * (`MY_PREFERENCES_QUERY_KEYS`) : écrire l'une ne retient pas l'autre.
 */
type Writes = { count: number; idle: Promise<void>; settle: () => void };

const writes = new WeakMap<object, Map<string, Writes>>();

const registerOf = (scope: object): Map<string, Writes> => {
  const held = writes.get(scope) ?? new Map<string, Writes>();
  writes.set(scope, held);
  return held;
};

const idleWrites = (): Writes => {
  let settle: () => void = () => undefined;
  const idle = new Promise<void>((resolve) => (settle = resolve));
  return { count: 0, idle, settle };
};

/** Annonce une écriture sur `queryKey` ; l'appelant la libère une fois, succès comme refus. */
export function holdPreferenceWrite(scope: object, queryKey: readonly unknown[]): () => void {
  const register = registerOf(scope);
  const key = JSON.stringify(queryKey);
  const held = register.get(key) ?? idleWrites();
  held.count += 1;
  register.set(key, held);
  return () => {
    held.count -= 1;
    if (held.count > 0) return;
    register.delete(key);
    held.settle();
  };
}

/** Rend la main quand plus aucune écriture sur `queryKey` n'est en vol. */
export async function preferenceWritesSettled(scope: object | undefined, queryKey: readonly unknown[]): Promise<void> {
  if (scope === undefined) return;
  const key = JSON.stringify(queryKey);
  for (let held = writes.get(scope)?.get(key); held !== undefined; held = writes.get(scope)?.get(key)) await held.idle;
}
