import { callStore, type CallStoreApi } from './call-store';

/**
 * **FERMER OU RECHARGER L'ONGLET PENDANT UN APPEL DEMANDE CONFIRMATION** (#25752).
 * Sur iOS un appel ne se perd pas d'un geste involontaire (quitter l'écran garde
 * l'appel et le dit au pair, `CallAppStateObserver`). Sur le web, fermer ou recharger
 * coupe le média sans rien demander : la passerelle tient la participation 60 s, le pair
 * lit « X se reconnecte… » puis l'appel finit. Transposition imposée par la plateforme :
 * la confirmation de départ du navigateur (`beforeunload`).
 *
 * Retenu pour un appel VIVANT côté onglet : sortant qui sonne, connexion, connecté,
 * reconnexion. Silence hors appel, en sonnerie ENTRANTE (rien n'est encore engagé) et sur
 * l'écran de fin. Aucun `call:end` n'est émis au départ de la page : la reprise après
 * rechargement (`call-resume.ts`, #3586) marche comme avant. Dans la coque Capacitor, aucun
 * écouteur (la coque n'a pas d'onglet). L'écouteur se pose à l'entrée dans l'appel et se
 * retire à sa fin. Module hors chunk du moteur.
 */

export type CallLeaveTarget = {
  readonly addEventListener: (type: 'beforeunload', listener: (event: BeforeUnloadEvent) => void) => void;
  readonly removeEventListener: (type: 'beforeunload', listener: (event: BeforeUnloadEvent) => void) => void;
};

export type CallLeaveGuardEnvironment = {
  readonly store: Pick<CallStoreApi, 'getState' | 'subscribe'>;
  readonly target: CallLeaveTarget;
  readonly shell: boolean;
};

const HELD_PHASES: ReadonlySet<string> = new Set(['outgoing', 'connecting', 'connected', 'reconnecting']);

const confirmLeave = (event: BeforeUnloadEvent): void => {
  event.preventDefault();
  event.returnValue = '';
};

export function bindCallLeaveGuard({ store, target, shell }: CallLeaveGuardEnvironment): () => void {
  if (shell) return () => undefined;
  let armed = false;
  const sync = (): void => {
    const call = store.getState().call;
    const held = call !== null && HELD_PHASES.has(call.phase.kind);
    if (held === armed) return;
    armed = held;
    if (held) target.addEventListener('beforeunload', confirmLeave);
    else target.removeEventListener('beforeunload', confirmLeave);
  };
  const stop = store.subscribe(sync);
  sync();
  return () => {
    stop();
    if (armed) target.removeEventListener('beforeunload', confirmLeave);
    armed = false;
  };
}

/** Le réel : la fenêtre de la page qui monte le pont. */
export function attachCallLeaveGuard(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  return bindCallLeaveGuard({ store: callStore, target: window, shell: __SHELL__ });
}
