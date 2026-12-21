/**
 * **LE GUET DE « CONNEXION… »** (#24459) — la loi pure de `CallReliabilityPolicy.evaluateConnecting`
 * et de `CallReliabilityWatchdog` (iOS), sans minuterie ni WebRTC : une suite d'échantillons
 * datés devient un verdict.
 *
 * Sans elle, un appel décroché (ou répondu) restait sur « Connexion… » SANS LIMITE : la sonnerie
 * de 45 s s'efface à la bascule `connecting`, et le lien ne relance que sur `disconnected` ou
 * `failed` — jamais sur un ICE qui ne s'établit pas.
 *
 * - **ICE** (`connecting`, une description du pair en main, ou un rejoignant qui attend celles des
 *   membres) : l'horloge court ; UNE relance ICE à `CONNECTING_RESTART_MS`, l'échec à
 *   `CONNECTING_FAIL_MS` — `RESUMING_CONNECTING_FAIL_MS` pour une reprise (iOS `connectingFailBudget`) ;
 * - **offre attendue** (l'appelé a décroché, l'offre n'est pas venue) : l'horloge ICE ne court pas,
 *   celle de l'offre prend la main (`CALL_OFFER_TIMEOUT_MS`, `CallRules.offerTimeout` iOS) ;
 * - `outgoing` et `connected` remettent tout à zéro ; tout autre état n'abandonne que les horloges
 *   (la relance dépensée reste dépensée) ; la sonnerie de l'appelé (`incoming`) n'est jamais guettée.
 */

export const CONNECTING_RESTART_MS = 12_000;
export const CONNECTING_FAIL_MS = 25_000;
/**
 * `CALL_OFFER_TIMEOUT_MS` (`CallRules.offerTimeout` iOS), en LITTÉRAL comme le budget suivant : ce
 * module vit dans un chunk à part (`call_connect_watch`), et `@meeshy/shared/types/call-rules` est
 * rangé dans celui du moteur — l'importer y ramènerait un import STATIQUE (`dynamic_only`). Le témoin
 * de la loi confronte les deux aux constantes partagées : une règle qui bouge rougit là.
 */
export const OFFER_TIMEOUT_MS = 30_000;
/** Une reprise attend la grâce du serveur plus un battement, sinon elle raccroche un appel que la passerelle lui tient encore : `CALL_REJOIN_GRACE_MS + CALL_HEARTBEAT_INTERVAL_MS` (iOS `CallResumePolicy.minimumReconnectWindow`). */
export const RESUMING_CONNECTING_FAIL_MS = 70_000;
/** Le pas du guet : il suffit à dater les seuils à 2 s près, comme la boucle de qualité. */
export const CONNECT_WATCH_TICK_MS = 2_000;

export type ConnectWatchState = {
  readonly connectingSince: number | null;
  readonly offerSince: number | null;
  readonly restarted: boolean;
};

/** `connecting` : guetté ; `reset` : `outgoing` / `connected` ; `idle` : tout autre état, dont la sonnerie de l'appelé. */
export type ConnectWatchPhase = 'connecting' | 'reset' | 'idle';

export type ConnectWatchSample = {
  readonly at: number;
  readonly phase: ConnectWatchPhase;
  /** Aucune description du pair n'est arrivée : l'appelé a décroché avant l'offre. */
  readonly awaitingOffer: boolean;
  /** Le budget de l'horloge ICE ; `CONNECTING_FAIL_MS` par défaut. */
  readonly failAfterMs?: number;
};

export type ConnectVerdict = 'wait' | 'restart-ice' | 'fail-connect' | 'fail-offer';

export type ConnectWatchStep = { readonly state: ConnectWatchState; readonly verdict: ConnectVerdict };

export const initialConnectWatch = (): ConnectWatchState => ({ connectingSince: null, offerSince: null, restarted: false });

const waiting = (state: ConnectWatchState): ConnectWatchStep => ({ state, verdict: 'wait' });

export function stepConnectWatch(state: ConnectWatchState, sample: ConnectWatchSample): ConnectWatchStep {
  if (sample.phase === 'reset') return waiting(initialConnectWatch());
  if (sample.phase === 'idle') return waiting({ ...state, connectingSince: null, offerSince: null });
  if (sample.awaitingOffer) {
    const offerSince = state.offerSince ?? sample.at;
    const next = { ...state, connectingSince: null, offerSince };
    return sample.at - offerSince >= OFFER_TIMEOUT_MS ? { state: next, verdict: 'fail-offer' } : waiting(next);
  }
  const connectingSince = state.connectingSince ?? sample.at;
  const elapsed = sample.at - connectingSince;
  const next = { ...state, connectingSince, offerSince: null };
  if (elapsed >= (sample.failAfterMs ?? CONNECTING_FAIL_MS)) return { state: next, verdict: 'fail-connect' };
  if (elapsed >= CONNECTING_RESTART_MS && !state.restarted) return { state: { ...next, restarted: true }, verdict: 'restart-ice' };
  return waiting(next);
}
