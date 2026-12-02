import { compile, match } from '@/lib/router';
import { ROUTES } from '@/routes/route-table';

import { THREAD_ANCHOR_PARAM } from './thread-anchor';

/**
 * **UN FLUX OUVERT DEPUIS UNE CONVERSATION Y REVIENT, À SA PLACE** (#21339,
 * parapluie #21305, référence iOS `ContentFlowReturn` dans
 * `LeadingEdgeBackSwipe.swift`).
 *
 * Toucher la carte d'un contenu dans une bulle ouvre son flux (le Feed sur la
 * publication, le lecteur de réels, le groupe de stories, l'humeur) par une
 * route EMPILÉE : le retour de l'historique et le retour système de la coque
 * Android (`MainActivity` : `WebView.goBack()`) la quittent déjà sans code
 * dédié. Mais le fil, démonté pendant ce temps, se rouvrait en bas. Juste
 * avant de partir, l'entrée du fil prend donc l'adresse qui nomme le message
 * de la carte (`?message=`, `thread-anchor.ts`) : au retour, le fil se rouvre
 * SUR lui, par le saut de la citation — une seule voie, la même que les liens
 * profonds.
 *
 * Le flux ouvert ainsi est ARMÉ pour le glissé du bord de début
 * (`use-edge-back-swipe.ts`) tant qu'on reste sur ses routes ; le quitter le
 * désarme. Une mémoire de module, comme celle du défilement (`router.tsx`) :
 * un rechargement l'oublie, et le retour de l'historique reste alors le chemin.
 */
const THREAD = compile(ROUTES.thread.pattern);

let armedRoutes: readonly string[] | null = null;

/** L'adresse du fil qui nomme le message de la carte ; `null` hors d'un fil. */
export function threadReturnHref(location: { readonly pathname: string; readonly search: string }, messageId: string): string | null {
  if (match(THREAD, location.pathname) === null) return null;
  const search = new URLSearchParams(location.search);
  search.set(THREAD_ANCHOR_PARAM, messageId);
  return `${location.pathname}?${search.toString()}`;
}

/**
 * Appelé au toucher de la carte, AVANT que la route du flux ne s'empile :
 * réécrit l'entrée du fil sans en ajouter une (le routeur n'en est pas
 * prévenu — la navigation qui suit le resynchronise) et arme le flux.
 */
export function leaveThreadForContentFlow(params: { readonly messageId: string; readonly flowRoutes: readonly string[] }): void {
  if (typeof window === 'undefined') return;
  const back = threadReturnHref(window.location, params.messageId);
  if (back === null) return;
  window.history.replaceState(window.history.state, '', back);
  armedRoutes = params.flowRoutes;
}

/** Le flux courant revient-il à une conversation ? Le quitter le désarme. */
export function contentFlowReturnArmed(routeKey: string): boolean {
  if (armedRoutes?.includes(routeKey) === true) return true;
  armedRoutes = null;
  return false;
}

export function disarmContentFlowReturn(): void {
  armedRoutes = null;
}
