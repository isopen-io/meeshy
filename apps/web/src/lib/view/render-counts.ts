/**
 * LE COMPTE DES RENDUS DU FIL (#5789), pour le seul gate qui le lit
 * (`scripts/check-thread-render-counts.mjs`). `__BENCH__` est un littéral de
 * construction : hors banc, chaque appel est un corps vide que la construction
 * élimine — aucun compteur ne voyage chez l'utilisateur.
 */
declare global {
  interface Window {
    __renderCounts?: Record<string, number>;
  }
}

const lastSeen = new Map<string, unknown>();

const add = (name: string): void => {
  const counts = (window.__renderCounts ??= {});
  counts[name] = (counts[name] ?? 0) + 1;
};

export function countRender(name: string): void {
  if (__BENCH__ > 0) add(name);
}

/** Une RÉFÉRENCE qui change sans que son contenu ait changé re-rend toutes les rangées mémoïsées : on la compte à part. */
export function countIdentity(name: string, value: unknown): void {
  if (__BENCH__ > 0) {
    if (lastSeen.has(name) && lastSeen.get(name) !== value) add(name);
    lastSeen.set(name, value);
  }
}
