import { createStore, type StoreApi } from 'zustand/vanilla';

import { currentPlaque, dismissPlaqueFrom, EMPTY_PLAQUE_QUEUE, enqueuePlaque, type CallPlaque, type CallPlaqueQueue } from './call-plaque';

/**
 * **LE MAGASIN DE LA PLAQUE** (#24219 ; `CallControlsController.post / answerPlaque / dismissPlaque` d'iOS) — la
 * file de `call-plaque.ts` et, pour chaque demande, la réponse qu'elle porte. `seq` croît à chaque pose et
 * `posted` retient, par identifiant, la pose qui l'a mise là : une annonce REPOSÉE repart pour ses 4 s, comme
 * `.task(id: plaque)` d'iOS la relance quand ses mots changent ; une AUTRE plaque posée derrière elle ne la relance pas.
 *
 * Aucun import de l'écran ni du moteur : toute annonce de l'appel (le mot d'un contrôle ; l'enregistrement et la transcription ; le partage d'écran y viendra par #24224) le
 * pose depuis son chunk, et la rangée — chargée après la première peinture — le lit.
 */

/** `seats` : les barres du bas qui montrent la file en ce moment — à zéro, un autre hôte doit la porter (`call-recording-layer.tsx`). */
export type CallPlaqueState = { readonly queue: CallPlaqueQueue; readonly seq: number; readonly posted: Readonly<Record<string, number>>; readonly seats: number };

export type CallPlaqueStoreApi = StoreApi<CallPlaqueState>;

const EMPTY_POSTED: Readonly<Record<string, number>> = {};

export const createCallPlaqueStore = (): CallPlaqueStoreApi => createStore<CallPlaqueState>(() => ({ queue: EMPTY_PLAQUE_QUEUE, seq: 0, posted: EMPTY_POSTED, seats: 0 }));

export const callPlaqueStore = createCallPlaqueStore();

type Answer = (accepted: boolean) => void;

/** Poser une plaque, tel que la pilule le remet aux chunks qui ne doivent pas importer son magasin. */
export type PostPlaque = (plaque: CallPlaque, onAnswer?: Answer) => void;

/** Les réponses vivent avec LEUR magasin (`plaqueAnswers` du contrôleur d'iOS) : un magasin vidé n'oublie que les siennes. */
const answersByStore = new WeakMap<CallPlaqueStoreApi, Map<string, Answer>>();

const answersOf = (store: CallPlaqueStoreApi): Map<string, Answer> => {
  const known = answersByStore.get(store);
  if (known !== undefined) return known;
  const created = new Map<string, Answer>();
  answersByStore.set(store, created);
  return created;
};

const withoutKey = (record: Readonly<Record<string, number>>, key: string): Readonly<Record<string, number>> =>
  Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));

export function postPlaque(plaque: CallPlaque, onAnswer?: Answer, store: CallPlaqueStoreApi = callPlaqueStore): void {
  const answers = answersOf(store);
  if (onAnswer === undefined) answers.delete(plaque.id);
  else answers.set(plaque.id, onAnswer);
  const { queue, seq, posted } = store.getState();
  const next = seq + 1;
  store.setState({ queue: enqueuePlaque(queue, plaque), seq: next, posted: { ...posted, [plaque.id]: next } });
}

export function dismissPlaque(id: string, store: CallPlaqueStoreApi = callPlaqueStore): void {
  answersOf(store).delete(id);
  const { queue, posted } = store.getState();
  const next = dismissPlaqueFrom(queue, id);
  if (next !== queue) store.setState({ queue: next, posted: withoutKey(posted, id) });
}

/** Une demande porte sa réponse : elle part UNE fois, puis la plaque se ferme. */
export function answerPlaque(id: string, accepted: boolean, store: CallPlaqueStoreApi = callPlaqueStore): void {
  const answer = answersOf(store).get(id);
  dismissPlaque(id, store);
  answer?.(accepted);
}

export function clearPlaques(store: CallPlaqueStoreApi = callPlaqueStore): void {
  answersOf(store).clear();
  if (store.getState().queue.length > 0) store.setState({ queue: EMPTY_PLAQUE_QUEUE, posted: EMPTY_POSTED });
}

/** La pilule dit qu'elle porte la file, et rend son siège en partant. */
export function holdPlaqueSeat(store: CallPlaqueStoreApi = callPlaqueStore): () => void {
  store.setState({ seats: store.getState().seats + 1 });
  return () => store.setState({ seats: Math.max(0, store.getState().seats - 1) });
}

export const shownPlaque = (state: CallPlaqueState): CallPlaque | null => currentPlaque(state.queue);

/** La pose qui a mis la plaque montrée à sa place : sa minuterie ne repart qu'avec elle. */
export const shownPlaquePosted = (state: CallPlaqueState): number => {
  const plaque = currentPlaque(state.queue);
  return plaque === null ? 0 : (state.posted[plaque.id] ?? 0);
};
