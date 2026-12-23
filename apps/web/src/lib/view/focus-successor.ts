import { useCallback, useRef } from 'react';

import { EXIT_ATTRIBUTE } from './exit-presence';

/**
 * **UNE LIGNE QUI PART REND LE FOCUS À SA VOISINE** (#21983) — accepter,
 * refuser, écarter ou débloquer retire la ligne qui portait le focus : sans
 * relève, il tombait sur `<body>` et le clavier repartait du haut de la page.
 * La liste observée suit la ligne focalisée ; quand elle devient inerte (sa
 * sortie commence, `exit-presence.tsx`) ou quitte la liste, le focus passe à
 * la ligne suivante, sinon à la précédente, sinon à `fallback()` — quand la
 * liste entière disparaît avec sa dernière ligne. La sortie d'une ligne se lit
 * aussi sur ce qui la PORTE : une section qui se replie avec sa dernière ligne
 * la rend inerte sans la marquer (#25411).
 */

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

const rowOf = (list: Element, target: EventTarget | null): Element | null => {
  if (!(target instanceof Element)) return null;
  const row = target.closest('li');
  return row !== null && row.parentElement === list ? row : null;
};

/** Une ligne reste si ni elle ni ce qui la porte n'est inerte : une section qui sort emporte ses lignes (#25411). */
const stays = (element: Element | null): element is HTMLElement =>
  element instanceof HTMLElement && element.tagName === 'LI' && !element.hasAttribute(EXIT_ATTRIBUTE) && element.closest('[inert]') === null && !element.hasAttribute('data-pagination-footer');

const ancestorsOf = (node: Element): readonly Element[] => (node.parentElement === null ? [] : [node.parentElement, ...ancestorsOf(node.parentElement)]);

const walk = (from: Node | null, step: (node: Element) => Element | null): HTMLElement | null => {
  const start = from instanceof Element ? from : null;
  const found = (node: Element | null): HTMLElement | null => (node === null ? null : stays(node) ? node : found(step(node)));
  return found(start);
};

const focusableIn = (row: HTMLElement | null): HTMLElement | null => row?.querySelector<HTMLElement>(FOCUSABLE) ?? null;

const focusLost = (row: Element): boolean => {
  const active = document.activeElement;
  return active === null || active === document.body || row.contains(active);
};

export function handFocusFrom(row: Element, siblings: { readonly next: Node | null; readonly previous: Node | null }, fallback: () => HTMLElement | null): void {
  if (!focusLost(row)) return;
  const target =
    focusableIn(walk(siblings.next, (node) => node.nextElementSibling)) ?? focusableIn(walk(siblings.previous, (node) => node.previousElementSibling)) ?? fallback();
  target?.focus();
}

function watch(node: HTMLElement, fallback: () => HTMLElement | null): () => void {
  const held: { row: Element | null } = { row: null };
  const remember = (event: FocusEvent) => {
    held.row = rowOf(node, event.target);
  };
  const observer = new MutationObserver((records) => {
    const row = held.row;
    if (row === null) return;
    const removal = records.find((record) => record.target === node && [...record.removedNodes].includes(row));
    if (removal !== undefined) {
      held.row = null;
      handFocusFrom(row, { next: removal.nextSibling, previous: removal.previousSibling }, fallback);
      return;
    }
    if (!stays(row)) {
      held.row = null;
      handFocusFrom(row, { next: row.nextElementSibling, previous: row.previousElementSibling }, fallback);
    }
  });
  node.addEventListener('focusin', remember);
  observer.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ['inert', EXIT_ATTRIBUTE] });
  /* La DERNIÈRE ligne ne sort pas seule : sa section entière devient inerte et se replie (#25411). Le focus doit
     partir au début de ce repli, pas à sa fin — un navigateur le rend sinon à `<body>`. */
  ancestorsOf(node).forEach((ancestor) => observer.observe(ancestor, { attributes: true, attributeFilter: ['inert', EXIT_ATTRIBUTE] }));
  return () => {
    node.removeEventListener('focusin', remember);
    observer.disconnect();
    const row = held.row;
    if (row === null) return;
    queueMicrotask(() => {
      if (!row.isConnected && focusLost(row)) fallback()?.focus();
    });
  };
}

/** La prise à poser sur la liste (`ref`) : elle s'attache au montage de la liste, se détache à son retrait. */
export function useFocusSuccessor(fallback: () => HTMLElement | null): (node: HTMLElement | null) => void {
  const latest = useRef(fallback);
  latest.current = fallback;
  const release = useRef<(() => void) | null>(null);
  return useCallback((node: HTMLElement | null) => {
    release.current?.();
    release.current = node === null ? null : watch(node, () => latest.current());
  }, []);
}
