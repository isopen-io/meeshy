import type { SendProgress } from './send-further';

/** La part de `BroadcastChannel` que la file emploie : ce qu'un onglet dit arrive aux autres, jamais à lui. */
export type SendChannel = {
  readonly postMessage: (message: unknown) => void;
  readonly addEventListener: (type: 'message', listener: (event: { readonly data: unknown }) => void) => void;
};

/** Ce que deux onglets se disent d'un envoi (#26881) : des rangs et un avancement, jamais un fichier. */
export type SendWord =
  /**
   * Annulés ici. `written` : l'appareil le sait aussi, un onglet qui les a déjà fait partir peut répondre. `all` : il
   * n'en restait aucun, et l'envoi a quitté l'appareil pour cette raison-là.
   */
  | { readonly kind: 'withdrawn'; readonly id: string; readonly indexes: readonly number[]; readonly written: boolean; readonly all: boolean }
  /** Trop tard : voici où l'envoi en est vraiment. */
  | { readonly kind: 'progress'; readonly id: string; readonly progress: SendProgress }
  /** Ce compte quitte l'appareil : aucun onglet n'y remet ses envois. */
  | { readonly kind: 'forgotten'; readonly viewerId: string };

const isWord = (data: unknown): data is SendWord => {
  if (typeof data !== 'object' || data === null) return false;
  const { kind, id, indexes, progress, viewerId } = data as Record<string, unknown>;
  if (kind === 'forgotten') return typeof viewerId === 'string';
  if (typeof id !== 'string') return false;
  return kind === 'withdrawn' ? Array.isArray(indexes) : kind === 'progress' && typeof progress === 'object' && progress !== null;
};

export type SendTalk = { readonly tell: (word: SendWord) => void; readonly listen: (hear: (word: SendWord) => void) => void };

/** Sans canal (vieux navigateur), l'autre onglet apprend tout à sa prochaine relecture. */
export const sendTalk = (channel: SendChannel | undefined): SendTalk => ({
  tell: (word) => {
    try {
      channel?.postMessage(word);
    } catch {
      /* Un canal fermé ne retient pas l'envoi. */
    }
  },
  listen: (hear) => channel?.addEventListener('message', ({ data }) => (isWord(data) ? hear(data) : undefined)),
});

export const browserSendChannel = (): SendChannel | undefined => (typeof BroadcastChannel === 'function' ? new BroadcastChannel('meeshy.send') : undefined);
