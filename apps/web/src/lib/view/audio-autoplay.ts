import type { Attachment } from '@/lib/api/types';

import { safeLocalStorage, type SafeStorage } from '../storage';

import { kindOf } from './message';

/**
 * LA LECTURE AUTOMATIQUE DU PLEIN ÉCRAN AUDIO (#26782) — ce qui suit un vocal
 * terminé, et le choix retenu par compte sur l'appareil. Miroir
 * `AudioFullscreenAutoplay.swift`. Éteinte tant que la personne n'a rien choisi ;
 * un stockage qui refuse d'écrire tient pour la séance ; la déconnexion efface la
 * clé (`purgeAccountLocalData`).
 */
export type AudioAutoplayPreference = {
  readonly isOn: (scope: string) => boolean;
  readonly set: (scope: string, on: boolean) => void;
  readonly subscribe: (listener: () => void) => () => void;
};

/** `scope` : `u_<compte>` (`readingModeScopeOf`). */
export const audioAutoplayStorageKey = (scope: string): string => `meeshy.audio-autoplay.${scope}`;

const isAudio = (attachment: Attachment): boolean => kindOf(attachment) === 'audio';

/** Le prochain vocal qui a le droit de se lancer seul, ou `null` : le dernier s'arrête. */
export function nextAutoplayed({
  items,
  index,
  startsAloneAt,
}: {
  readonly items: readonly Attachment[];
  readonly index: number;
  readonly startsAloneAt: (index: number) => boolean;
}): number | null {
  const next = items.findIndex((attachment, at) => at > index && isAudio(attachment) && startsAloneAt(at));
  return next === -1 ? null : next;
}

export const hasAnotherAudio = (items: readonly Attachment[], index: number): boolean => items.some((attachment, at) => at !== index && isAudio(attachment));

export function audioAutoplayPreference(storage: SafeStorage = safeLocalStorage()): AudioAutoplayPreference {
  const session = new Map<string, boolean>();
  const listeners = new Set<() => void>();
  const isOn = (scope: string): boolean => {
    const chosen = session.get(scope);
    if (chosen !== undefined) return chosen;
    try {
      return storage.getItem(audioAutoplayStorageKey(scope)) === '1';
    } catch {
      return false;
    }
  };
  return {
    isOn,
    set: (scope, on) => {
      if (isOn(scope) === on) return;
      session.set(scope, on);
      try {
        if (on) storage.setItem(audioAutoplayStorageKey(scope), '1');
        else storage.removeItem(audioAutoplayStorageKey(scope));
      } catch {
        /* Le choix tient la séance. */
      }
      for (const listener of Array.from(listeners)) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

let shared: AudioAutoplayPreference | null = null;

/** La préférence de l'appareil, créée au premier usage (jamais à l'import). */
export function deviceAudioAutoplay(): AudioAutoplayPreference {
  shared ??= audioAutoplayPreference();
  return shared;
}
