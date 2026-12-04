import { useEffect, useRef } from 'react';
import { useStore } from 'zustand/react';
import { createStore } from 'zustand/vanilla';

import { audioCarryStore } from './audio-carry';

type AudioFullscreenRequest = { readonly attachmentId: string | null; readonly until: number };

export const AUDIO_FULLSCREEN_REQUEST_MS = 4000;

const NONE: AudioFullscreenRequest = { attachmentId: null, until: 0 };

const store = createStore<AudioFullscreenRequest>(() => NONE);

export const requestAudioFullscreen = (attachmentId: string | null): void =>
  store.setState(attachmentId === null ? NONE : { attachmentId, until: Date.now() + AUDIO_FULLSCREEN_REQUEST_MS });

audioCarryStore.subscribe((state, previous) => {
  if (state.carried === null && previous.carried !== null) store.setState(NONE);
});

const live = (state: AudioFullscreenRequest): string | null => (state.attachmentId !== null && Date.now() <= state.until ? state.attachmentId : null);

export const pendingAudioFullscreen = (): string | null => {
  const asked = live(store.getState());
  if (asked === null && store.getState() !== NONE) store.setState(NONE);
  return asked;
};

export function useAudioFullscreenRequest(attachmentId: string, open: () => void): void {
  const isAsked = useStore(store, (state) => state.attachmentId === attachmentId);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!isAsked) return;
    const asked = pendingAudioFullscreen();
    requestAudioFullscreen(null);
    if (asked === attachmentId) latest.current();
  }, [isAsked, attachmentId]);
}
