import { CALL_WAITING_HANDOFF_MS } from '@meeshy/shared/types/call-rules';

import { mediaCoordinator, type MediaCoordinator } from '@/lib/view/media-coordinator';

import { isCallLive, type ActiveCall, type CallStoreApi } from './call-store';

/**
 * **UN APPEL PREND LE SON DE MEESHY** (#25901, jumelle de `CallRingPlaybackLaw` + `CallRingPlayback` iOS, #11063 ;
 * `CallRingPlaybackLaw.kt` Android) :
 *
 * - l'appel ENTRANT sonne ⇒ la vidéo, le vocal, le reel, le mini-lecteur BAISSENT (`duck`) ;
 * - on décroche ⇒ la lecture s'ARRÊTE, marquée « interrompue » (elle reprend au retour au repos, après le panneau de
 *   fin) et le volume est rendu ;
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
  /** Injectable : la minuterie de la fenêtre de passation (défaut : `setTimeout`). */
  readonly schedule?: (fn: () => void, ms: number) => void;
};

/**
 * Un appel VIVANT qui passe au repos sans panneau de fin est le plus souvent une PASSATION (« raccrocher et répondre »
 * tient le repos `CALL_WAITING_HANDOFF_MS` avant de décrocher l'autre) : la reprise attend que la fenêtre soit passée.
 */
export const RESUME_AFTER_HANDOFF_MS = CALL_WAITING_HANDOFF_MS * 2;

export function bindCallRingPlayback(env: CallRingPlaybackEnvironment): () => void {
  const coordinator = env.coordinator ?? mediaCoordinator;
  const schedule = env.schedule ?? ((fn: () => void, ms: number): void => void setTimeout(fn, ms));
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
  const atRest = (): boolean => env.store.getState().call === null;
  /**
   * La lecture interrompue reprend au RETOUR AU REPOS, jamais sous le panneau de fin (`resumeAfterSystemCall` iOS,
   * attaché à `.idle`), et plus tard, revérifié : un nouvel appel qui chasse le panneau passe par le repos dans la
   * même tâche (un tour suffit), une passation d'appel en attente le tient une demi-seconde (sa fenêtre) — aucun des
   * deux ne doit relancer un vocal une fraction de seconde avant de l'arrêter de nouveau.
   */
  const resumeAtRest = (): void => {
    if (releaseInterruption === null || !atRest()) return;
    const end = releaseInterruption;
    releaseInterruption = null;
    end();
  };
  const sync = (): void => {
    const next = callPlaybackStateOf(env.store.getState().call);
    const effect = callRingPlaybackEffect(previous, next);
    const leftLive = previous !== 'idle';
    previous = next;
    if (effect === 'duck') releaseDuck ??= coordinator.duck();
    if (effect === 'interrupt' || effect === 'interruptAndRestore') interrupt();
    if (effect === 'restore' || effect === 'interruptAndRestore') restore();
    if (releaseInterruption === null || !atRest()) return;
    if (leftLive) schedule(resumeAtRest, RESUME_AFTER_HANDOFF_MS);
    else queueMicrotask(resumeAtRest);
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
