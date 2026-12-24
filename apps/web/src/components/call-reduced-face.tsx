import { useLayoutEffect, type RefObject } from 'react';
import { useStore } from 'zustand/react';

import { StreamVideo } from '@/components/call-media-elements';
import { meeshyMotionRecipe } from '@/components/kit/meeshy-motion';
import { PeerAvatar } from '@/components/peer-avatar';
import { bannerFormArrived, takeForm } from '@/lib/calls/call-bubble-handoff';
import { remoteSource } from '@/lib/calls/call-pip';
import { arrivalKeyframes, type ReducedShape } from '@/lib/calls/call-reduced-form';
import { peerColor } from '@/lib/calls/call-speaker-color';
import { hiddenInThread, visibleThreadStore, type ActiveCall } from '@/lib/calls/call-store';
import { initialsOf } from '@/lib/view/conversation';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

/**
 * **CE QUE LE BANDEAU ET LA VIGNETTE PARTAGENT** (#24161 ; `CallDockMorphFace.swift`) — l'image de l'autre (sa vidéo à
 * la place de son avatar), et l'arrivée élastique d'une forme depuis le cadre de celle qui la quitte.
 */
export function CallPeerImage({ call, size, label }: { readonly call: ActiveCall; readonly size: number; readonly label: string }) {
  const source = remoteSource(call);
  return (
    <span className="relative grid shrink-0 place-items-center overflow-hidden rounded-full" style={{ width: size, height: size }} data-call-peer-image={source === null ? 'avatar' : 'video'}>
      {source === null ? (
        <PeerAvatar presenceKey={call.peerKey ?? undefined} initials={initialsOf(call.title)} color={peerColor(call)} size={size} {...(call.avatar === null ? {} : { src: call.avatar })} />
      ) : (
        <StreamVideo stream={source.stream} mirrored={source.mirrored} fit={source.fit} className="absolute inset-0 size-full" label={label} />
      )}
    </span>
  );
}

export function useHiddenInThread(call: ActiveCall): boolean {
  return useStore(visibleThreadStore, (state) => hiddenInThread(call, state.conversationId));
}

/**
 * Après les effets qui montrent la forme (la couche supérieure de la vignette) : avant eux, elle n'a pas de cadre. Avant
 * la peinture : la forme ne paraît jamais à sa place avant d'en partir (#24401, « dans la même image »).
 */
export function useFormArrival(element: RefObject<HTMLElement | null>, shape: ReducedShape, callId: string | null): void {
  useLayoutEffect(() => {
    const target = element.current;
    const from = takeForm(shape, Date.now(), callId ?? undefined);
    if (target === null || from === null) return;
    const reduced = prefersReducedMotion();
    const recipe = meeshyMotionRecipe('morph', reduced);
    target.animate?.(arrivalKeyframes(from, target.getBoundingClientRect(), reduced), { duration: recipe.durationMs, easing: recipe.easing });
    bannerFormArrived(callId);
  }, []);
}
