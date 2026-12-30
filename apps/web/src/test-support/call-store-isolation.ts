import { afterEach } from 'bun:test';

import { callStore } from '@/lib/calls/call-store';

/**
 * L'APPEL EN COURS NE TRAVERSE PAS LES TÉMOINS (#18596) — jumelle de `presence-isolation.ts`. Un appel laissé
 * par un fichier fait croire au suivant que l'utilisateur est déjà en ligne.
 */
export function clearLeakedCall(): void {
  const state = callStore.getState();
  if (state.call === null && state.waiting === null && state.notice === null && state.feedback === null) return;
  try {
    callStore.setState(callStore.getInitialState(), true);
  } catch {
    return;
  }
}

afterEach(clearLeakedCall);
