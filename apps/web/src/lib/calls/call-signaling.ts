import { useSyncExternalStore } from 'react';
import { createStore } from 'zustand/vanilla';

import type { SocketClient } from '@/lib/net/socket';

/**
 * **LA SOCKET DE SIGNALISATION, VUE DE L'APPEL** (#24129 ; `observeSignalingConnection` de
 * `CallSignalingRouter.swift`, `CallReliabilityPolicy.signalingDegraded` d'iOS et d'Android). Le média
 * est pair à pair : une socket qui tombe ne coupe JAMAIS un appel établi, elle diffère seulement
 * ce qui passe par le serveur (micro, raccroché, relais ICE) jusqu'au retour de la connexion.
 * Ce module ne fait que LIRE la socket ; il n'a aucun pouvoir sur la vie de l'appel.
 *
 * `connected` vaut `true` tant qu'aucune socket n'est liée : l'inconnu n'est pas une panne.
 */
export const callSignalingStore = createStore<{ readonly connected: boolean }>(() => ({ connected: true }));

/** Un appel ÉTABLI dont la socket est perdue — hors appel, ou avant qu'il soit établi, rien à dire. */
export const signalingDegraded = ({ callEstablished, socketConnected }: { readonly callEstablished: boolean; readonly socketConnected: boolean }): boolean => callEstablished && !socketConnected;

const subscribe = (onChange: () => void): (() => void) => callSignalingStore.subscribe(onChange);

export const useSignalingConnected = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => callSignalingStore.getState().connected,
    () => true,
  );

/** Branché par le pont d'appel à chaque connexion ; rend la fonction qui le débranche. */
export function watchCallSignaling(socket: Pick<SocketClient, 'connected' | 'on' | 'off'>): () => void {
  const set = (connected: boolean) => () => callSignalingStore.setState({ connected });
  const up = set(true);
  const down = set(false);
  callSignalingStore.setState({ connected: socket.connected });
  socket.on('connect', up);
  socket.on('disconnect', down);
  return () => {
    socket.off('connect', up);
    socket.off('disconnect', down);
    callSignalingStore.setState({ connected: true });
  };
}
