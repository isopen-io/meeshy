import { useStore } from 'zustand/react';

import { callStore, type ActiveCall } from './call-store';

/**
 * **CE QUE CET APPAREIL EST, FACE À UN APPEL QU'UNE SURFACE ANNONCE** (#24243, miroir de
 * `ActiveCallIdentity.Presence`, iOS #24185) — la ligne de liste et la bulle du fil comparent leur
 * conversation ou leur `callId` à l'appel de l'onglet, lu dans `callStore`, sans l'observer elles-mêmes.
 *
 * - `not-in` : l'onglet n'y est pas, la surface propose de le rejoindre ;
 * - `in-the-call` : il y est, la surface le dit et son geste ramène l'écran d'appel (jamais un second `join`) ;
 * - `ringing-here` : il sonne pour cet appel, le bandeau porte la réponse, la surface ne propose rien ;
 * - `ended-here` : l'appel vient de finir ici alors que la liste garde encore l'appel du serveur, rien à proposer.
 */
export type CallPresence = 'not-in' | 'in-the-call' | 'ringing-here' | 'ended-here';

/** Un `callId` absent (`null` : la bulle n'en a pas reçu) ne ressemble à aucun appel, pas même à un appel sortant encore sans identifiant. */
export type CallPresenceTarget = { readonly callId: string | null } | { readonly conversationId: string };

const presenceWhenMatching = (call: ActiveCall): CallPresence => {
  if (call.phase.kind === 'ended') return 'ended-here';
  return call.phase.kind === 'incoming' ? 'ringing-here' : 'in-the-call';
};

export function callPresence(call: ActiveCall | null, target: CallPresenceTarget): CallPresence {
  if (call === null) return 'not-in';
  const matches = 'callId' in target ? target.callId !== null && call.callId === target.callId : call.conversationId === target.conversationId;
  return matches ? presenceWhenMatching(call) : 'not-in';
}

/** La présence lue dans le magasin : une primitive, donc la rangée ne se redessine qu'à un vrai changement. */
export function useCallPresence(target: CallPresenceTarget): CallPresence {
  return useStore(callStore, (state) => callPresence(state.call, target));
}
