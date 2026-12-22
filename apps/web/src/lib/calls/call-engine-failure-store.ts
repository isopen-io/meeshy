import { createStore } from 'zustand/vanilla';

/**
 * **UN GESTE D'APPEL DONT LE MOTEUR NE VIENT PAS LE DIT** — le toast « L'appel n'a pas pu démarrer · Réessayer ».
 * `retry` rejoue le geste ; `null` = rien à dire. Magasin à part, sans le moteur : la couche d'appel (montée partout)
 * s'y abonne sans rien tirer dans la première peinture.
 */
export type CallEngineFailureState = { readonly retry: (() => void) | null };

export const callEngineFailureStore = createStore<CallEngineFailureState>(() => ({ retry: null }));
