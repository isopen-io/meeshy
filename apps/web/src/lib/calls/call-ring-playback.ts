import { mediaCoordinator, type MediaCoordinator } from '@/lib/view/media-coordinator';

import { isCallLive, type ActiveCall, type CallStoreApi } from './call-store';

/**
 * **UN APPEL PREND LE SON DE MEESHY** (#25901, jumelle de `CallRingPlaybackLaw` + `CallRingPlayback` iOS, #11063 ;
 * `CallRingPlaybackLaw.kt` Android) :
 *
 * - l'appel ENTRANT sonne ⇒ la vidéo, le vocal, le reel, le mini-lecteur BAISSENT (`duck`) ;
 * - on décroche ⇒ la lecture s'ARRÊTE, marquée « interrompue » (elle reprend au retour au repos) et le volume est rendu ;
 * - on refuse, l'appel est manqué ou annulé ⇒ le volume remonte (`restore`) ;
 * - un appel SORTANT (c'est l'utilisateur qui l'a lancé) arrête la lecture tout de suite (`interrupt`).
 *
 * La loi est pure : « état d'avant → état d'après → effet ». Une pause voulue par l'utilisateur survit (le coordinateur
 * ne reprend que le média qui jouait). Module HORS du chunk du moteur d'appel : il ne lit que le magasin.
 */
export type CallPlaybackState = 'idle' | 'ringing-in' | 'active';

export type CallRingPlaybackEffect = 'none' | 'duck' | 'interrupt' | 'interruptAndRestore' | 'restore';

export function callPlaybackStateOf(call: ActiveCall | null): CallPlaybackState {
  if (!isCallLive(call)) return 'idle';
  return call?.phase.kind === 'incoming' ? 'ringing-in' : 'active';
}

export function callRingPlaybackEffect(from: CallPlaybackState, to: CallPlaybackState): CallRingPlaybackEffect {
  if (from === 'ringing-in') {
    if (to === 'ringing-in') return 'none';
    return to === 'active' ? 'interruptAndRestore' : 'restore';
  }
  if (from === 'active' || to === 'idle') return 'none';
  return to === 'ringing-in' ? 'duck' : 'interrupt';
}

export type CallRingPlaybackEnvironment = {
  readonly store: Pick<CallStoreApi, 'getState' | 'subscribe'>;
  readonly coordinator?: MediaCoordinator;
};

export function bindCallRingPlayback(env: CallRingPlaybackEnvironment): () => void {
  const coordinator = env.coordinator ?? mediaCoordinator;
  let previous: CallPlaybackState = 'idle';
  let releaseDuck: (() => void) | null = null;
  let releaseInterruption: (() => void) | null = null;

  const interrupt = (): void => {
    releaseInterruption ??= coordinator.interrupt();
  };
  const restore = (): void => {
    releaseDuck?.();
    releaseDuck = null;
  };
  const sync = (): void => {
    const next = callPlaybackStateOf(env.store.getState().call);
    const effect = callRingPlaybackEffect(previous, next);
    previous = next;
    if (effect === 'duck') releaseDuck ??= coordinator.duck();
    if (effect === 'interrupt' || effect === 'interruptAndRestore') interrupt();
    if (effect === 'restore' || effect === 'interruptAndRestore') restore();
    if (next === 'idle' && releaseInterruption !== null) {
      const end = releaseInterruption;
      releaseInterruption = null;
      end();
    }
  };
  const stop = env.store.subscribe(sync);
  sync();
  return () => {
    stop();
    restore();
    releaseInterruption?.();
    releaseInterruption = null;
  };
}
