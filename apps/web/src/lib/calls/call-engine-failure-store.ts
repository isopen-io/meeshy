import { createStore } from 'zustand/vanilla';

/**
 * **UN GESTE D'APPEL DONT LE MOTEUR NE VIENT PAS LE DIT** — le toast « L'appel n'a pas pu démarrer · Réessayer ».
 * `retry` rejoue le geste ; `null` = rien à dire. Magasin à part, sans le moteur : la couche d'appel (montée partout)
 * s'y abonne sans rien tirer dans la première peinture.
 */
export type CallEngineFailureState = { readonly retry: (() => void) | null };

export const callEngineFailureStore = createStore<CallEngineFailureState>(() => ({ retry: null }));

/** Un geste dont le moteur est venu retire l'échec dit ; rien n'est notifié quand il n'y avait rien à retirer. */
export function forgetCallEngineFailure(): void {
  if (callEngineFailureStore.getState().retry !== null) callEngineFailureStore.setState({ retry: null });
}

/** Retire l'échec dit par CE `retry` seulement : celui d'un autre geste, dit entre-temps, reste. */
export function withdrawCallEngineFailure(retry: () => void): void {
  if (callEngineFailureStore.getState().retry === retry) forgetCallEngineFailure();
}
