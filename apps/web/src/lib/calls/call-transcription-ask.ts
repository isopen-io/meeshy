import { createStore } from 'zustand/vanilla';

/**
 * **LA DEMANDE DE TRANSCRIRE MA VOIX, EN ATTENTE DE SA PLAQUE** (#24380) — le contrôleur des sous-titres (chunk
 * `call_captions`) ne connaît ni la langue ni l'écran : il dépose ici ce qu'il fera de la réponse, et l'écran
 * (`call-control-overlays.tsx`) la prend, pose la plaque dans la langue du lecteur et lui rend « Transcrire » ou
 * « Pas maintenant ». Même passage de relais que `callNoticeStore` pour le mot d'un contrôle.
 */

export type TranscriptionAsk = { readonly answer: (accepted: boolean) => void };

export type TranscriptionAskState = { readonly ask: TranscriptionAsk | null };

export const callTranscriptionAskStore = createStore<TranscriptionAskState>(() => ({ ask: null }));

export const askTranscription = (answer: (accepted: boolean) => void): void => callTranscriptionAskStore.setState({ ask: { answer } });

/** L'écran prend la demande : elle n'est posée qu'une fois. */
export function takeTranscriptionAsk(): TranscriptionAsk | null {
  const { ask } = callTranscriptionAskStore.getState();
  if (ask !== null) callTranscriptionAskStore.setState({ ask: null });
  return ask;
}

export const cancelTranscriptionAsk = (): void => {
  if (callTranscriptionAskStore.getState().ask !== null) callTranscriptionAskStore.setState({ ask: null });
};
