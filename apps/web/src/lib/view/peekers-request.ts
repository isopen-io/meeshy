import { createStore } from 'zustand/vanilla';

import type { Conversation } from '@/lib/api/types';

/**
 * LA MODALE « QUI ÉPIE » (#26295) — toucher 👀 la demande ici, l'hôte de la
 * coquille (`components/peekers-sheet-mount.tsx`) la charge et la montre.
 * Un magasin hors de React : la ligne et l'en-tête qui la demandent ne se
 * redessinent pas pour elle, et elle leur survit (liste virtualisée).
 */
export type PeekersSheetRequest = {
  readonly conversation: Conversation;
  readonly viewerId: string;
  /** Le bouton touché, à qui rendre le focus. */
  readonly opener: HTMLElement | null;
};

export const peekersSheetStore = createStore<{ readonly request: PeekersSheetRequest | null }>(() => ({ request: null }));

export const openPeekersSheet = (request: PeekersSheetRequest): void => peekersSheetStore.setState({ request });

export const closePeekersSheet = (): void => {
  if (peekersSheetStore.getState().request !== null) peekersSheetStore.setState({ request: null });
};
