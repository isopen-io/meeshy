import type { QueryClient } from '@tanstack/react-query';

import type { MotionState } from '@meeshy/shared/types/motion';

import type { StartCallRequest } from '@/lib/calls/engine';

import { maybeDrivingStore } from './maybe-driving-store';
import { motionStateOf } from './motion-states';

/**
 * **« PEUT-ÊTRE AU VOLANT »** (#18754, ACT-02) — la présentation du mode `automotive` au GESTE D'APPEL. Ce n'est pas
 * une donnée : ni iOS ni Android ne distinguent le conducteur du passager, d'où « peut-être », jamais « conduit ».
 *
 * Quand j'appelle (audio ou vidéo) une personne dont l'état servi, non expiré, est `automotive`, la demande d'appel
 * est RETENUE ici et un avertissement s'interpose : « Appeler quand même » ou « Annuler ». Un seul
 * geste de plus, aucun blocage. Un appel de groupe n'est jamais retenu : l'avertissement parle d'UNE personne.
 *
 * Module LÉGER (le cache et le magasin `maybe-driving-store.ts`) : `call-actions.ts` le lit à chaque départ d'appel, sur toutes les routes.
 */

/** Faut-il avertir avant d'appeler ? Seulement pour un `automotive` servi et pas encore expiré. */
export function shouldWarnMaybeDriving(state: Pick<MotionState, 'mode' | 'expiresAt'> | null, now: number): boolean {
  return state !== null && state.mode === 'automotive' && Date.parse(state.expiresAt) > now;
}


/**
 * Retient l'appel quand il faut avertir, et le dit (`true`) ; sinon ne touche à rien (`false`) et l'appel part.
 * Mon propre compte ne se range jamais dans le cache du mode : il ne peut pas me retenir.
 */
export function holdIfMaybeDriving({
  request,
  client,
  now,
  store = maybeDrivingStore,
}: {
  readonly request: StartCallRequest;
  readonly client: QueryClient;
  readonly now: number;
  readonly store?: typeof maybeDrivingStore;
}): boolean {
  if (request.isGroup || request.peerKey === undefined || request.peerKey === null) return false;
  if (!shouldWarnMaybeDriving(motionStateOf(client, request.peerKey, now), now)) return false;
  store.setState({ held: request });
  return true;
}
