import { useEffect, useRef } from 'react';
import { useStore } from 'zustand/react';
import { createStore } from 'zustand/vanilla';

type AudioFullscreenRequest = { readonly attachmentId: string | null };

const store = createStore<AudioFullscreenRequest>(() => ({ attachmentId: null }));

export const requestAudioFullscreen = (attachmentId: string | null): void => store.setState({ attachmentId });

export const pendingAudioFullscreen = (): string | null => store.getState().attachmentId;

export function useAudioFullscreenRequest(attachmentId: string, open: () => void): void {
  const isAsked = useStore(store, (state) => state.attachmentId === attachmentId);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!isAsked) return;
    requestAudioFullscreen(null);
    latest.current();
  }, [isAsked]);
}
