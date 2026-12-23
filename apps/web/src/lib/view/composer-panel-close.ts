/**
 * FERMER LE PANNEAU D'AJOUT DEPUIS LE FIL (#26167) — le panneau du (+) tient la
 * place du clavier et part comme lui, sur un lancé fort. Son état appartient au
 * composeur : le fil le DEMANDE par un événement qui remonte du panneau, jumeau
 * d'iOS (`ComposerAddPanelPresence.requestClose`).
 */
const CLOSE_REQUEST = 'meeshy:composer-panel-close';

export function openComposerPanel(composer: ParentNode | null): HTMLElement | null {
  return composer?.querySelector<HTMLElement>('[data-composer-panel]') ?? null;
}

export function requestComposerPanelClose(panel: HTMLElement): void {
  panel.dispatchEvent(new CustomEvent(CLOSE_REQUEST, { bubbles: true }));
}

export function onComposerPanelCloseRequest(root: HTMLElement, close: () => void): () => void {
  root.addEventListener(CLOSE_REQUEST, close);
  return () => root.removeEventListener(CLOSE_REQUEST, close);
}
