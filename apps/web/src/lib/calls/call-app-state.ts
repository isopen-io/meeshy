import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events';

import type { CallStoreApi } from './call-store';

/**
 * **L'ONGLET EN ARRIÈRE-PLAN LE DIT À LA PASSERELLE** (#24474 ; `CallAppStateObserver`
 * d'iOS, `startBackgroundMonitoring`). iOS émet `call:backgrounded` en quittant le premier plan
 * pendant un appel OU une sonnerie, et `call:foregrounded` au retour. La passerelle en déduit le
 * délai de battement (`CALL_BACKGROUND_HEARTBEAT_TIMEOUT_MS`, 300 s, au lieu de 120 s) : sans ce
 * signal un onglet caché est coupé trop tôt. Comme sur iOS, rien n'est relayé au pair.
 *
 * Transposition web : `visibilitychange`. Le navigateur n'impose pas de suspendre la caméra,
 * donc rien d'autre ne bouge. Un seul signal par appel et par transition ; hors appel, silence ;
 * l'écouteur est retiré avec la dernière fonction rendue. Module hors chunk du moteur.
 */

type Emit = (event: string, payload: { readonly callId: string; readonly participantId: string }) => void;

export type CallAppStateEnvironment = {
  readonly store: Pick<CallStoreApi, 'getState' | 'subscribe'>;
  readonly visible: () => boolean;
  readonly onVisibilityChange: (listener: () => void) => () => void;
  readonly emit: Emit;
  readonly connected: () => boolean;
  readonly onConnect?: (listener: () => void) => () => void;
  /** Le compte connecté ; la passerelle résout elle-même le participant réel. */
  readonly participantId: () => string | null;
};

export function bindCallAppState(env: CallAppStateEnvironment): () => void {
  /* L'appel que la passerelle croit en arrière-plan : il ne se quitte que sur un
     call:foregrounded REMIS, ou quand l'appel finit (la passerelle l'oublie alors seule). */
  let reported: string | null = null;

  const liveCallId = (): string | null => {
    const call = env.store.getState().call;
    if (call === null || call.callId === null || call.phase.kind === 'ended') return null;
    return call.callId;
  };

  const send = (event: string, callId: string): boolean => {
    const participantId = env.participantId();
    if (participantId === null || !env.connected()) return false;
    env.emit(event, { callId, participantId });
    return true;
  };

  const sync = (): void => {
    const callId = liveCallId();
    if (reported !== callId) reported = null;
    if (callId === null) return;
    const hidden = !env.visible();
    if (hidden && reported === null && send(CLIENT_EVENTS.CALL_BACKGROUNDED, callId)) reported = callId;
    if (!hidden && reported === callId && send(CLIENT_EVENTS.CALL_FOREGROUNDED, callId)) reported = null;
  };

  const stopStore = env.store.subscribe(sync);
  const stopVisibility = env.onVisibilityChange(sync);
  /* Une socket neuve ne sait rien de l'onglet : caché, il le lui redit ; revenu, le
     call:foregrounded resté en souffrance part maintenant. */
  const stopConnect = env.onConnect?.(() => {
    if (!env.visible()) reported = null;
    sync();
  });
  sync();
  return () => {
    stopStore();
    stopVisibility();
    stopConnect?.();
    reported = null;
  };
}
