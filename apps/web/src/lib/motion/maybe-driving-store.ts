import { createStore } from 'zustand/vanilla';

import type { StartCallRequest } from '@/lib/calls/engine';

/**
 * **L'APPEL RETENU PAR « PEUT-ÊTRE AU VOLANT »** (#18754, ACT-02) — le seul magasin, à part de la loi
 * (`maybe-driving.ts`) : la couche d'appel, montée sur toutes les routes, s'y abonne sans tirer le cache du mode dans
 * la première peinture. L'appel est gardé ENTIER : il part tel quel à « Appeler quand même ».
 */
export type MaybeDrivingState = { readonly held: StartCallRequest | null };

export const maybeDrivingStore = createStore<MaybeDrivingState>(() => ({ held: null }));
