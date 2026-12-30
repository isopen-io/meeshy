import { useCallback, useEffect, useRef, type RefObject } from 'react';

/**
 * **LE DÉFILEMENT DE LA FICHE D'UNE CONVERSATION** (#17909) — un seul conteneur défile. Deux gestes en dépendent :
 * la barre compacte paraît quand le nom est passé en haut, et changer d'onglet, barre épinglée, montre le début du
 * nouveau panneau. RIEN NE SE REND AU DÉFILEMENT : l'écouteur, passif, pose ou retire un attribut.
 */
export type DetailsScroll = {
  readonly scrollerRef: RefObject<HTMLDivElement | null>;
  readonly nameRef: RefObject<HTMLHeadingElement | null>;
  readonly compactRef: RefObject<HTMLSpanElement | null>;
  readonly tabsRef: RefObject<HTMLDivElement | null>;
  readonly panelRef: RefObject<HTMLDivElement | null>;
  /** Barre épinglée : revient au début du panneau. Sinon, la page ne bouge pas. */
  readonly showPanelStart: () => void;
};

/** La distance d'un élément au haut du contenu qui défile, repères positionnés compris. */
const topWithin = (element: Element | null | undefined, scroller: HTMLElement): number =>
  element instanceof HTMLElement && element !== scroller ? element.offsetTop + topWithin(element.offsetParent, scroller) : 0;

export function useDetailsScroll(): DetailsScroll {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLHeadingElement>(null);
  const compactRef = useRef<HTMLSpanElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller === null) return undefined;
    const sync = (): void => {
      compactRef.current?.toggleAttribute('data-shown', scroller.scrollTop > topWithin(nameRef.current, scroller));
    };
    sync();
    scroller.addEventListener('scroll', sync, { passive: true });
    return () => scroller.removeEventListener('scroll', sync);
  }, []);

  const showPanelStart = useCallback(() => {
    const scroller = scrollerRef.current;
    const panel = panelRef.current;
    if (scroller === null || panel === null) return;
    const pinnedAt = topWithin(panel, scroller) - (tabsRef.current?.offsetHeight ?? 0);
    if (scroller.scrollTop > pinnedAt) scroller.scrollTop = pinnedAt;
  }, []);

  return { scrollerRef, nameRef, compactRef, tabsRef, panelRef, showPanelStart };
}
