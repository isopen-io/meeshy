import { CONNECT_WATCH_TICK_MS, CONNECTING_FAIL_MS, initialConnectWatch, RESUMING_CONNECTING_FAIL_MS, stepConnectWatch, type ConnectWatchPhase, type ConnectWatchState } from './call-connect-watch';
import type { ActiveCall } from './call-store';

/**
 * **LE GUET DE « CONNEXION… », DANS LE MOTEUR** (#24459) — la loi vit dans `call-connect-watch.ts` ;
 * ici, la minuterie (un pas de 2 s tant que l'appel vit) et ses deux effets : relancer l'ICE de
 * chaque lien, ou finir l'appel en `failed`.
 */

export type EngineConnectWatchDeps = {
  readonly now: () => number;
  readonly repeat: (fn: () => void, ms: number) => unknown;
  readonly stopRepeat: (handle: unknown) => void;
  readonly read: () => ActiveCall | null;
  /** Une description du pair est arrivée (offre ou réponse) : l'ICE a de quoi négocier. */
  readonly answered: () => boolean;
  /** L'appel est une REPRISE (« Reprendre l'appel ») : son budget est la grâce du serveur, pas 25 s. */
  readonly resuming: () => boolean;
  /** UNE relance ICE de chaque lien, avant la première connexion. */
  readonly restartIce: () => void;
  /** Le délai est dépassé : on quitte côté serveur et l'appel finit `failed`. */
  readonly fail: () => void;
};

export type EngineConnectWatch = {
  /** Idempotent : un seul guet par appel. Son premier pas est pris tout de suite : l'offre attendue se compte depuis le décroché. */
  readonly start: () => void;
  readonly stop: () => void;
};

/**
 * `outgoing` et `connected` remettent tout à zéro. `connecting` est guetté : l'appelé qui a décroché
 * avant l'offre attend l'offre ; tout autre — l'appelant qu'on a répondu, le rejoignant d'un appel en
 * cours qui attend les offres des membres (iOS `rejoinActiveCall`, sans minuteur d'offre) — court
 * l'horloge ICE. L'appelant qui sonne est `outgoing` (sa sonnerie de 45 s le tient). Le reste est inerte.
 */
export function phaseOf(call: ActiveCall | null, answered: boolean): { readonly phase: ConnectWatchPhase; readonly awaitingOffer: boolean } {
  const kind = call?.phase.kind;
  if (kind === 'outgoing' || kind === 'connected') return { phase: 'reset', awaitingOffer: false };
  if (kind !== 'connecting') return { phase: 'idle', awaitingOffer: false };
  return { phase: 'connecting', awaitingOffer: !answered && call?.direction === 'incoming' };
}

export function createEngineConnectWatch(deps: EngineConnectWatchDeps): EngineConnectWatch {
  let handle: unknown = null;
  let state: ConnectWatchState = initialConnectWatch();

  const stop = (): void => {
    if (handle !== null) deps.stopRepeat(handle);
    handle = null;
    state = initialConnectWatch();
  };

  const tick = (): void => {
    const failAfterMs = deps.resuming() ? RESUMING_CONNECTING_FAIL_MS : CONNECTING_FAIL_MS;
    const step = stepConnectWatch(state, { at: deps.now(), failAfterMs, ...phaseOf(deps.read(), deps.answered()) });
    state = step.state;
    if (step.verdict === 'restart-ice') deps.restartIce();
    else if (step.verdict === 'fail-connect' || step.verdict === 'fail-offer') deps.fail();
  };

  return {
    start: () => {
      if (handle !== null) return;
      state = initialConnectWatch();
      handle = deps.repeat(tick, CONNECT_WATCH_TICK_MS);
      tick();
    },
    stop,
  };
}
