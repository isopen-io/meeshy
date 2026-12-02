/**
 * **LE FLUX ARMÉ POUR LE RETOUR PAR LE BORD** (#21339) — la seule question que
 * la coquille pose avant le premier pixel : « le flux affiché a-t-il été ouvert
 * depuis la carte d'une conversation ? ». Une mémoire de module, posée par
 * `content-flow-return.ts` au toucher de la carte : un rechargement l'oublie, et
 * le retour de l'historique reste alors le chemin. Isolée de ce qui réécrit le
 * fil pour ne rien peser de plus au démarrage.
 */
let armedRoutes: readonly string[] | null = null;

export function armContentFlowReturn(routes: readonly string[]): void {
  armedRoutes = routes;
}

/** Le flux courant revient-il à une conversation ? Le quitter le désarme. */
export function contentFlowReturnArmed(routeKey: string): boolean {
  if (armedRoutes?.includes(routeKey) === true) return true;
  armedRoutes = null;
  return false;
}

export function disarmContentFlowReturn(): void {
  armedRoutes = null;
}
