import { bindCallRingPlayback } from './call-ring-playback';
import { callStore } from './call-store';

/**
 * Branche la loi de la sonnerie sur le magasin d'appel de l'application, UNE fois : le pont se repose à chaque
 * connexion du socket, et un détachement relâcherait l'interruption d'un appel qui dure (le son reprendrait sous la voix).
 */
let bound: (() => void) | null = null;

export function attachCallRingPlayback(): () => void {
  bound ??= bindCallRingPlayback({ store: callStore });
  return () => undefined;
}
