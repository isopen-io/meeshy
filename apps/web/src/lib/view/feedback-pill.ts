import { createStore, type StoreApi } from 'zustand/vanilla';

/**
 * LA PILULE DES RETOURS (#26117) — miroir de `FeedbackToastManager` (iOS) : UNE phrase, verte, orange
 * ou rouge, qui descend du haut de l'écran et y rentre. La dernière remplace la précédente ; rien
 * n'est rangé. Le texte arrive traduit : ce module ne connaît ni catalogue ni écran.
 */
export type FeedbackPillKind = 'success' | 'warning' | 'error';

export type FeedbackPill = {
  /** Stable pour un même événement : le redire ne le ré-annonce pas. */
  readonly id: string;
  readonly kind: FeedbackPillKind;
  readonly message: string;
  /** Toucher la pilule l'accomplit ; son verbe est écrit dedans (« Ouvrir »). */
  readonly action?: { readonly label: string; readonly run: () => void } | undefined;
};

export type FeedbackPillState = { readonly current: FeedbackPill | null };

export const FEEDBACK_PILL_MS = 3000;
export const FEEDBACK_PILL_ACTION_MS = 6000;

export const feedbackPillLifetime = (pill: FeedbackPill): number => (pill.action === undefined ? FEEDBACK_PILL_MS : FEEDBACK_PILL_ACTION_MS);

export const createFeedbackPillStore = (): StoreApi<FeedbackPillState> => createStore<FeedbackPillState>(() => ({ current: null }));

export const feedbackPillStore = createFeedbackPillStore();

export const showFeedbackPill = (pill: FeedbackPill, store = feedbackPillStore): void => {
  if (store.getState().current?.id !== pill.id) store.setState({ current: pill });
};

/** Ne retire que CETTE pilule : le départ d'une ancienne n'emporte jamais sa remplaçante. */
export const dismissFeedbackPill = (id: string, store = feedbackPillStore): void => {
  if (store.getState().current?.id === id) store.setState({ current: null });
};

/** À la déconnexion : ce qui a été dit à un compte ne se lit pas sous le suivant. */
export const clearFeedbackPill = (store = feedbackPillStore): void => store.setState({ current: null });
