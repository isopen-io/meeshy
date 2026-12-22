import { useLayoutEffect, useRef, type ReactNode } from 'react';

import { prefersReducedMotion } from '@/lib/view/reduced-motion';

/** La sortie d'une bande : le fondu de la plaque (`thread-composer.css`), plus court sous « réduire les animations ». */
export const COMPOSER_BAND_EXIT_MS = 220;
export const COMPOSER_BAND_REDUCED_EXIT_MS = 160;

/** Ce qui sort n'est plus la bande : ni ses ancres ni ses noms ne la désignent encore. */
const forget = (node: Element) => {
  for (const { name } of [...node.attributes]) if (/^(id|role|title|data-.*|aria-.*)$/.test(name)) node.removeAttribute(name);
};

/**
 * UNE BANDE AU-DESSUS DE LA LIGNE (#25712) — réponse, pièces en attente, menu des effets, emojis, onde du vocal, mise en
 * forme. Elle appelle la plaque de verre tant qu'elle est ouverte (`[data-composer-band]`, `thread-composer.css`) et
 * paraît par l'animation de son contenu.
 *
 * ELLE S'EN VA EN FONDU, À SA PLACE : l'état change tout de suite (le focus, les écouteurs, l'arbre d'accessibilité),
 * et le nœud déjà détaché finit de s'effacer, inerte, dans un logement que le rendu ne touche pas. Sa hauteur se libère à
 * la fin : la barre est posée sur le bas de l'écran, la ligne ne bouge donc jamais.
 */
export function ComposerBand({ children }: { readonly children: ReactNode }) {
  const open = children !== null && children !== undefined && children !== false;
  const live = useRef<HTMLDivElement | null>(null);
  const leaving = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const node = live.current;
    const slot = leaving.current;
    slot?.replaceChildren();
    return () => {
      if (node === null || slot === null || !slot.isConnected || node.isConnected || typeof node.animate !== 'function') return;
      forget(node);
      for (const child of node.querySelectorAll('*')) forget(child);
      slot.replaceChildren(node);
      const duration = prefersReducedMotion() ? COMPOSER_BAND_REDUCED_EXIT_MS : COMPOSER_BAND_EXIT_MS;
      node.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing: 'ease-out', fill: 'forwards' });
      setTimeout(() => node.remove(), duration);
    };
  }, [open]);

  return (
    <>
      {open ? (
        <div ref={live} data-composer-band="">
          {children}
        </div>
      ) : null}
      <div ref={leaving} className="composer-band-leaving" aria-hidden inert />
    </>
  );
}
