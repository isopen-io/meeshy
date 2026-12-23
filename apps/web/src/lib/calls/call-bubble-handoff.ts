import { createStore } from 'zustand/vanilla';

import { callStore, type ActiveCall } from './call-store';

/**
 * **LE RELAIS DE LA VIGNETTE À L'ÉCRAN D'APPEL** (#24334 ; `CallFormHandoff.swift` d'iOS, #24322) — rouvert
 * depuis la bulle, l'écran grandit depuis elle en partant transparent : démontée à l'instant, elle laissait
 * voir la liste nue. `held` nomme l'appel dont la vignette reste à sa place, sous l'écran, jusqu'à ce qu'il
 * se soit posé (`releaseBubble`, appelé par l'arrivée de l'écran) ; la replier de nouveau, raccrocher ou
 * changer d'appel la rend aussi.
 */
export const bubbleHandoffStore = createStore<{ readonly held: string | null }>(() => ({ held: null }));

export const releaseBubble = (): void => {
  if (bubbleHandoffStore.getState().held !== null) bubbleHandoffStore.setState({ held: null });
};

const alive = (call: ActiveCall): boolean => call.phase.kind !== 'incoming' && call.phase.kind !== 'ended';

callStore.subscribe(({ call }, { call: before }) => {
  if (call === null || call.display !== 'full' || !alive(call)) return releaseBubble();
  if (before?.callId === call.callId && before.display === 'bubble' && alive(before)) return bubbleHandoffStore.setState({ held: call.callId });
  if (bubbleHandoffStore.getState().held !== call.callId) releaseBubble();
});
