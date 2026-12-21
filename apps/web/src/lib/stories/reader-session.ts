import type { ReaderPresentation } from './framing';

/**
 * **CHROME VISIBLE ⇔ NI PLEIN ÉCRAN, NI PAUSE D'APPUI LONG** (directive
 * porteur du 2026-12-05, #21966, `docs/product/meeshy-reader-modele.md`
 * § « Les deux gestes du lecteur de stories »).
 *
 * Les deux causes s'AJOUTENT. Elles se croisaient (`fullscreen !== hold`) :
 * un appui long en plein écran RÉVÉLAIT le chrome et recardait la scène.
 * Le double tap et les pauses système (onglet caché, appel) ne sont pas des
 * causes : ils ne touchent pas au chrome.
 */
export type StoryReaderSession = {
  /** La session ouverte en glissant vers le haut, ou par le menu. */
  readonly fullscreen: boolean;
  /** La story est figée par un appui long. */
  readonly holdPaused: boolean;
};

export function storyChromeHeld({ fullscreen, holdPaused }: StoryReaderSession): boolean {
  return fullscreen || holdPaused;
}

/** La scène est cardée sous le chrome, et ajustée au viewport entier dès qu'il cède. */
export function storyReaderPresentation(session: StoryReaderSession): ReaderPresentation {
  return storyChromeHeld(session) ? 'free' : 'carded';
}
