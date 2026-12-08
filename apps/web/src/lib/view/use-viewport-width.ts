import { useSyncExternalStore } from 'react';

/**
 * **LA LARGEUR DE LA FENÊTRE** — ce que la loi de taille des stickers
 * (`stickerDisplaySide`, #22945) appelle « largeur de la conversation ».
 * L'échelle ne réduit un sticker que sous ~360 px, où le fil occupe toute la
 * fenêtre ; au-delà, la largeur exacte de la colonne ne change rien. Hors
 * navigateur, aucune réduction.
 */
const subscribe = (listener: () => void): (() => void) => {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
};

const read = (): number => (typeof window === 'undefined' ? Number.POSITIVE_INFINITY : window.innerWidth);
const server = (): number => Number.POSITIVE_INFINITY;

export function useViewportWidth(): number {
  return useSyncExternalStore(subscribe, read, server);
}
