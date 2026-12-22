import { useLayoutEffect, useState } from 'react';

/**
 * **L'HÔTE DE CE QUI DOIT RESTER TOUCHABLE AU-DESSUS D'UNE MODALE** (#10539).
 *
 * Un `<dialog>` ouvert par `showModal()` rend INERTE tout ce qui n'est pas son
 * descendant et se peint dans la couche supérieure du navigateur : la bannière
 * in-app, portée par `<body>`, passait dessous — ni visible, ni touchable. Aucun
 * `z-index` n'y change rien. Deux lois du navigateur la sortent de là, ensemble :
 * un DESCENDANT de la modale n'est pas inerte, et un `popover` montré se peint
 * dans la couche supérieure, hors du cadre, du rognage et des transformations de
 * son parent. La bannière vit donc DANS la modale du dessus, en `popover`.
 *
 * Contrairement à l'appel qui COUVRE (`use-call-presentation.ts`), elle ne s'ouvre
 * pas en modale elle-même : elle volerait le focus du champ qu'on remplit et rendrait
 * la feuille inerte à chaque message reçu. L'appel RÉDUIT suit le même chemin que
 * la bannière (#25924) : son porteur passe dans la modale du dessus.
 *
 * Sans modale — ou quand c'est l'appel qui tient la couche supérieure — l'hôte
 * reste `<body>`, et rien ne change. De même sur un navigateur sans API
 * Popover : c'est aussi elle qui garantit `:modal`, qu'on n'interroge pas sans.
 */
export function topModalHost(): HTMLElement {
  const modals = [...document.querySelectorAll<HTMLElement>('dialog:modal')];
  return modals.some((dialog) => dialog.hasAttribute('data-call-stage')) ? document.body : (modals.pop() ?? document.body);
}

type Carrier = HTMLElement & { showPopover?: () => void };

/** L'hôte que le porteur doit rejoindre : la modale du dessus, ou `<body>` sans elle ou sans API Popover. */
export function carrierHost(carrier: Carrier): HTMLElement {
  return carrier.showPopover === undefined ? document.body : topModalHost();
}

/** Déplace le porteur — jamais son contenu, qui ne se remonte pas — et le montre en `popover` hors de `<body>`. */
export function moveCarrier(carrier: Carrier, host: HTMLElement): void {
  if (carrier.parentElement === host) return;
  carrier.popover = host === document.body ? null : 'manual';
  host.appendChild(carrier);
  if (carrier.popover !== null) carrier.showPopover?.();
}

const follow = (carrier: Carrier): void => moveCarrier(carrier, carrierHost(carrier));

/* La feuille de style du navigateur donne à un `popover` une bordure, une marge
   intérieure et la couleur du système : le porteur n'en veut pas — son contenu
   est `fixed`, sa boîte reste vide. */
export function createCarrier(): HTMLElement {
  const carrier = document.createElement('div');
  carrier.style.cssText = 'border:0;padding:0;color:inherit';
  return carrier;
}

/** Observe ce qui ouvre, ferme ou retire une modale ; rend de quoi cesser. */
export function watchModals(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['open'] });
  return () => observer.disconnect();
}

/** Le porteur d'un portail qui SUIT la modale du dessus, sans démonter son contenu. */
export function useTopModalHost(): HTMLElement {
  const [carrier] = useState(createCarrier);

  useLayoutEffect(() => {
    const sync = () => follow(carrier);
    sync();
    const stop = watchModals(sync);
    return () => {
      stop();
      carrier.remove();
    };
  }, [carrier]);

  return carrier;
}
