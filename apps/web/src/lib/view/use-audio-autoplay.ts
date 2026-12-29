import { useEffect, useRef, useSyncExternalStore } from 'react';

import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import type { Attachment } from '@/lib/api/types';
import { resolveViewer } from '@/lib/api/viewer';
import { readingModeScopeOf } from '@/lib/reading-mode/scope';

import { deviceAudioAutoplay, nextAutoplayed } from './audio-autoplay';

/** Le compte dont le choix se retient — `u_<compte>`, ou `local` sans identité. */
export const audioAutoplayScope = (): string => readingModeScopeOf(resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }));

/** Le choix du compte, partagé par toutes les pages ouvertes : l'une l'allume, sa voisine le lit. */
export function useAudioAutoplay(): readonly [on: boolean, set: (on: boolean) => void] {
  const preference = deviceAudioAutoplay();
  const read = (): boolean => preference.isOn(audioAutoplayScope());
  return [useSyncExternalStore(preference.subscribe, read, () => false), (on) => preference.set(audioAutoplayScope(), on)];
}

/**
 * LA FIN D'UN VOCAL PASSE AU SUIVANT, SI LA PERSONNE L'A CHOISI (#26782) — le
 * choix se lit à la fin du son, jamais à son début : allumer l'interrupteur
 * pendant l'écoute vaut pour ce vocal-ci. Sans suite, la lecture s'arrête.
 */
export function useAdvanceWhenEnded(params: {
  readonly element: HTMLAudioElement | null;
  readonly isActive: boolean;
  readonly items: readonly Attachment[];
  readonly index: number;
  readonly startsAloneAt: (index: number) => boolean;
  readonly onAdvance: ((index: number) => void) | undefined;
}): void {
  const latest = useRef(params);
  latest.current = params;
  const { element, isActive } = params;
  useEffect(() => {
    if (element === null || !isActive) return undefined;
    const onEnded = (): void => {
      if (!deviceAudioAutoplay().isOn(audioAutoplayScope())) return;
      const next = nextAutoplayed(latest.current);
      if (next !== null) latest.current.onAdvance?.(next);
    };
    element.addEventListener('ended', onEnded);
    return () => element.removeEventListener('ended', onEnded);
  }, [element, isActive]);
}
