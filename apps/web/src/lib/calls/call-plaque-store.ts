import { createStore, type StoreApi } from 'zustand/vanilla';

import { currentPlaque, dismissPlaqueFrom, EMPTY_PLAQUE_QUEUE, enqueuePlaque, type CallPlaque, type CallPlaqueQueue } from './call-plaque';

/**
 * **LE MAGASIN DE LA PLAQUE** (#24219 ; `CallControlsController.post / answerPlaque / dismissPlaque` d'iOS) — la
 * file de `call-plaque.ts` et, pour chaque demande, la réponse qu'elle porte. `seq` croît à chaque pose : une
 * annonce reposée repart pour ses 4 s, comme `.task(id: plaque)` d'iOS la relance quand ses mots changent.
 *
 * Aucun import de l'écran ni du moteur : toute annonce de l'appel (le mot d'un contrôle, l'enregistrement) le
 * pose depuis son chunk, et la rangée — chargée après la première peinture — le lit.
 */

export type CallPlaqueState = { readonly queue: CallPlaqueQueue; readonly seq: number };

export type CallPlaqueStoreApi = StoreApi<CallPlaqueState>;

export const createCallPlaqueStore = (): CallPlaqueStoreApi => createStore<CallPlaqueState>(() => ({ queue: EMPTY_PLAQUE_QUEUE, seq: 0 }));

export const callPlaqueStore = createCallPlaqueStore();

type Answer = (accepted: boolean) => void;

const answers = new Map<string, Answer>();

export function postPlaque(plaque: CallPlaque, onAnswer?: Answer, store: CallPlaqueStoreApi = callPlaqueStore): void {
  if (onAnswer === undefined) answers.delete(plaque.id);
  else answers.set(plaque.id, onAnswer);
  const { queue, seq } = store.getState();
  store.setState({ queue: enqueuePlaque(queue, plaque), seq: seq + 1 });
}

export function dismissPlaque(id: string, store: CallPlaqueStoreApi = callPlaqueStore): void {
  answers.delete(id);
  const { queue, seq } = store.getState();
  const next = dismissPlaqueFrom(queue, id);
  if (next !== queue) store.setState({ queue: next, seq });
}

/** Une demande porte sa réponse : elle part UNE fois, puis la plaque se ferme. */
export function answerPlaque(id: string, accepted: boolean, store: CallPlaqueStoreApi = callPlaqueStore): void {
  const answer = answers.get(id);
  dismissPlaque(id, store);
  answer?.(accepted);
}

export function clearPlaques(store: CallPlaqueStoreApi = callPlaqueStore): void {
  answers.clear();
  if (store.getState().queue.length > 0) store.setState({ queue: EMPTY_PLAQUE_QUEUE, seq: store.getState().seq });
}

export const shownPlaque = (state: CallPlaqueState): CallPlaque | null => currentPlaque(state.queue);
