import { useEffect, useLayoutEffect, type RefObject } from 'react';
import { useStore } from 'zustand/react';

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
 *   réduire l'appel le rend à la conversation qu'il a sous les yeux.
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

/** L'étage qui porte `element` a-t-il une modale étrangère ouverte sous lui ? Réduit, l'appel s'y peindrait dessous (#25914). */
export function stageCoveredByForeignModal(element: Element | null): boolean {
  const layer = element?.closest('dialog') ?? null;
  return layer !== null && foreignModalOpen(layer);
}

function leaveForeignFullscreen(dialog: HTMLDialogElement): void {
  const element = document.fullscreenElement;
  if (element === null || element === undefined || dialog.contains(element)) return;
  void document.exitFullscreen?.().catch(() => undefined);
}

export function useCallPresentation(layer: RefObject<HTMLDialogElement | null>): void {
  const covers = useStore(callStore, (state) => callCoversScreen(state.call, incomingFormOf(state.call)));
  /* La bannière ne couvre pas (#23184) : l'écran d'en dessous reste vivant. Elle monte pourtant au-dessus d'une feuille modale, sans quoi la sonnerie resterait cachée derrière. */
  const banner = useStore(callStore, (state) => bannerShown(state.call, incomingFormOf(state.call)));
  const shown = covers || banner;
  const live = useStore(callStore, (state) => isCallLive(state.call));
  useConversationViewingSuspension(covers);

  useEffect(() => {
    const dialog = layer.current;
    if (dialog === null || typeof dialog.showModal !== 'function') return;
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
  }, [shown, layer]);

  useLayoutEffect(() => {
    const dialog = layer.current;
    if (dialog === null) return;
    const keep = (event: Event) => event.preventDefault();
    dialog.addEventListener('cancel', keep);
    return () => {
      dialog.removeEventListener('cancel', keep);
      /* L'étage se démonte avec l'appel : une modale RETIRÉE du document ne rend pas le focus qu'elle a pris, une
         modale FERMÉE le rend — au champ de la recherche qu'elle couvrait (#25914). Avant le retrait, donc à la
         mise en page : un effet passif se nettoie une fois l'étage parti. */
      if (isModal(dialog)) dialog.close();
    };
  }, [layer]);

  useEffect(() => {
    if (!live || typeof document === 'undefined') return;
    const dialog = layer.current;
    interruptPlayback(document.querySelectorAll<HTMLMediaElement>('video, audio'), (element) => dialog?.contains(element) === true);
  }, [live, layer]);
}
