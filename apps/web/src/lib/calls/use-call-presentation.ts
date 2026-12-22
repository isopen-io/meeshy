import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useStore } from 'zustand/react';

import { carrierHost, moveCarrier, rememberFocus, watchModals } from '@/lib/view/top-modal-host';
import { useConversationViewingSuspension } from '@/lib/view/use-conversation-viewing';

import { callCoversScreen, interruptPlayback, presentationModeFor } from './call-presentation';
import { bannerShown, callStore, incomingFormOf, isCallLive } from './call-store';

/**
 * **LA COUCHE D'APPEL MONTE AU-DESSUS DE CE QUI LA COUVRIRAIT** (#8727) — le
 * branchement DOM de `call-presentation.ts`, posé par `CallLayer` sur son
 * `<dialog>` englobant (ouvert NON modal par son attribut `open` : aucune
 * étape de focus, on continue d'écrire sous la pastille).
 *
 * - l'écran d'appel couvre et une feuille MODALE étrangère est ouverte ⇒ la
 *   couche se rouvre en modale : dernière de la couche supérieure, elle passe
 *   au-dessus et la feuille devient inerte le temps de l'appel ;
 * - réduite ou raccrochée ⇒ elle redevient NON modale (attribut `open`, sans
 *   voler le focus) : la feuille d'en dessous revit, intacte — et démontée
 *   avec l'appel, elle se FERME d'abord, pour rendre le focus (#25914) ;
 * - la grande bannière d'un appel entrant (#23184) ne couvre rien et n'ôte pas la page de dessous ; elle ne se rouvre
 *   en modale que si une feuille modale la cacherait ;
 * - un élément étranger en plein écran (`requestFullscreen`) est quitté à
 *   l'arrivée de l'écran d'appel ;
 * - à l'arrivée de l'appel, ce qui joue hors de la couche se met en pause ;
 * - tant que l'écran d'appel couvre, l'utilisateur quitte « ici » (#9065) :
 *   réduire l'appel le rend à la conversation qu'il a sous les yeux ;
 * - réduit sous une feuille modale (#25924, `CallReturnPoint.showsBubble` d'iOS),
 *   le PORTEUR de la couche passe dans la modale du dessus, en `popover`
 *   (`top-modal-host.ts`) : sous elle, le bandeau ou la vignette serait inerte et
 *   caché, micro ouvert. Le même nœud, jamais remonté ; il revient sur `<body>`
 *   AVANT de se rouvrir en modale, et n'entre dans la feuille qu'APRÈS l'avoir
 *   rendue vivante — un `<dialog>` modal qu'on déplace sort de la couche
 *   supérieure sans rendre le focus ;
 * - ce qu'elle retire en tenant le focus (« Raccrocher » du bandeau réduit) le rend
 *   à la modale du dessus, comme une modale fermée le rend (#25959, `rememberFocus`).
 */

const isModal = (dialog: HTMLDialogElement): boolean => {
  try {
    return dialog.matches(':modal');
  } catch {
    return false;
  }
};

const foreignModalOpen = (dialog: HTMLDialogElement): boolean =>
  [...document.querySelectorAll('dialog')].some((other) => other !== dialog && !dialog.contains(other) && other.open && isModal(other));

function leaveForeignFullscreen(dialog: HTMLDialogElement): void {
  const element = document.fullscreenElement;
  if (element === null || element === undefined || dialog.contains(element)) return;
  void document.exitFullscreen?.().catch(() => undefined);
}

function present(dialog: HTMLDialogElement, shown: boolean): void {
  if (typeof dialog.showModal !== 'function') return;
  if (shown) leaveForeignFullscreen(dialog);
  const mode = presentationModeFor({ covers: shown, foreignModalOpen: foreignModalOpen(dialog) });
  if (mode === 'modal' && !isModal(dialog)) {
    dialog.close();
    dialog.showModal();
    return;
  }
  if (mode === 'inline' && isModal(dialog)) {
    dialog.close();
    dialog.setAttribute('open', '');
  }
}

/** Ce qui couvre se pose sur `<body>`, d'où il se rouvre en modale ; ce qui est réduit suit la modale du dessus. */
const place = (carrier: HTMLElement | undefined, shown: boolean): void => {
  if (carrier !== undefined) moveCarrier(carrier, shown ? document.body : carrierHost(carrier));
};

export function useCallPresentation(layer: RefObject<HTMLDialogElement | null>, carrier?: HTMLElement): void {
  const covers = useStore(callStore, (state) => callCoversScreen(state.call, incomingFormOf(state.call)));
  /* La bannière ne couvre pas (#23184) : l'écran d'en dessous reste vivant. Elle monte pourtant au-dessus d'une feuille modale, sans quoi la sonnerie resterait cachée derrière. */
  const banner = useStore(callStore, (state) => bannerShown(state.call, incomingFormOf(state.call)));
  const shown = covers || banner;
  const live = useStore(callStore, (state) => isCallLive(state.call));
  useConversationViewingSuspension(covers);
  /* Ce que la couche PRÉSENTE, pas ce que le magasin demande : entre les deux, l'ancienne valeur garde le porteur où la modale l'attend. */
  const presented = useRef(shown);

  useEffect(() => {
    presented.current = shown;
    if (shown) place(carrier, true);
    const dialog = layer.current;
    if (dialog !== null) present(dialog, shown);
    if (!shown) place(carrier, false);
  }, [shown, layer, carrier]);

  useLayoutEffect(() => {
    const dialog = layer.current;
    if (dialog === null) return;
    const keep = (event: Event) => event.preventDefault();
    dialog.addEventListener('cancel', keep);
    const focus = rememberFocus(dialog);
    return () => {
      dialog.removeEventListener('cancel', keep);
      focus.stop();
      /* L'étage se démonte avec l'appel : une modale RETIRÉE du document ne rend pas le focus qu'elle a pris, une
         modale FERMÉE le rend — au champ de la recherche qu'elle couvrait (#25914). Avant le retrait, donc à la
         mise en page : un effet passif se nettoie une fois l'étage parti. Ce que la fermeture ne rend pas — le
         bouton qui l'avait est déjà retiré, ou l'étage n'était pas modal —, la mémoire du focus le rend (#25959). */
      if (isModal(dialog)) dialog.close();
      focus.release();
    };
  }, [layer]);

  /* Après celle qui referme la couche modale : un démontage la referme d'abord, le porteur s'en va ensuite. */
  useLayoutEffect(() => {
    if (carrier === undefined) return;
    const sync = () => place(carrier, presented.current);
    sync();
    const stop = watchModals(sync);
    return () => {
      stop();
      carrier.remove();
    };
  }, [carrier]);

  useEffect(() => {
    if (!live || typeof document === 'undefined') return;
    const dialog = layer.current;
    interruptPlayback(document.querySelectorAll<HTMLMediaElement>('video, audio'), (element) => dialog?.contains(element) === true);
  }, [live, layer]);
}
