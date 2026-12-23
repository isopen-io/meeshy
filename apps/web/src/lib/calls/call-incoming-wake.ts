import { CALL_RING_TIMEOUT_MS } from '@meeshy/shared/types/call-rules';

/**
 * **UN APPEL ENTRANT DONT LE MOTEUR NE VIENT PAS SE RETENTE, PUIS SE DIT** (#25894) — le port d'appel garde en file tout
 * `call:*` arrivé avant le moteur et appelle `wake` ; l'`import()` du moteur peut échouer (déploiement, coupure brève) et
 * rien ne le rappelait avant un nouvel événement : l'appel ne sonnait jamais dans l'onglet. Ici, `wake` retente à 1 s,
 * puis 3 s, puis toutes les 5 s ; au troisième échec (4 s après le premier), l'échec est dit, pendant que l'appel sonne
 * encore, par le toast des gestes (`call-engine-failure-layer.tsx`), dont « Réessayer » retente sur-le-champ. La retente
 * continue en silence, et à chaque retour en ligne, tant que l'appel peut sonner et au plus le temps de la sonnerie de la
 * passerelle (`CALL_RING_TIMEOUT_MS`) ; passé ce délai, les sonneries en file sont oubliées (`expire`) : un moteur venu
 * plus tard ne fait pas sonner un appel mort. **Le toast part avec la sonnerie** (#26038) : fin, manqué, décroché
 * ailleurs ou fenêtre expirée, l'échec dit ICI est retiré (`withdraw`) — jamais celui d'un geste. Sur iOS le moteur est
 * dans le binaire : le cas n'existe pas.
 *
 * Module SANS le moteur : il vit dans le chunk de la connexion (`api/realtime.ts`), jamais dans `call_engine`.
 */
const RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000, 5_000];
const SAY_AFTER_FAILURES = 3;

export type IncomingWakeEnv = {
  readonly load: () => Promise<unknown>;
  /** La file garde-t-elle encore un appel qui peut sonner ? */
  readonly mayRing: () => boolean;
  readonly fail: (retry: () => void) => void;
  readonly recovered: () => void;
  /** Plus aucun appel en file ne peut sonner : retire l'échec dit par ce `retry`, et lui seul. */
  readonly withdraw: (retry: () => void) => void;
  /** La sonnerie est passée sans moteur : les appels en file ne sonneront plus. */
  readonly expire: () => void;
  readonly now: () => number;
  readonly later: (run: () => void, ms: number) => void;
  /** S'abonne au retour en ligne ; rend le désabonnement. */
  readonly online: (run: () => void) => () => void;
  readonly windowMs?: number;
};

type Episode = { readonly startedAt: number; readonly unsubscribe: () => void; failures: number; loading: boolean; said: boolean };

export function createIncomingWake(env: IncomingWakeEnv): () => void {
  const windowMs = env.windowMs ?? CALL_RING_TIMEOUT_MS;
  const state: { episode: Episode | null; timer: number } = { episode: null, timer: 0 };

  const end = (): void => {
    state.episode?.unsubscribe();
    state.episode = null;
    state.timer += 1;
  };

  const silence = (): void => {
    end();
    env.withdraw(retryNow);
  };

  const attempt = (): void => {
    const episode = state.episode;
    if (episode === null || episode.loading) return;
    episode.loading = true;
    state.timer += 1;
    env.load().then(
      () => {
        end();
        env.recovered();
      },
      () => failed(episode),
    );
  };

  const failed = (episode: Episode): void => {
    if (state.episode !== episode) return;
    episode.loading = false;
    episode.failures += 1;
    if (!env.mayRing()) return silence();
    if (episode.failures >= SAY_AFTER_FAILURES && !episode.said) {
      episode.said = true;
      env.fail(retryNow);
    }
    const delay = RETRY_DELAYS_MS[Math.min(episode.failures, RETRY_DELAYS_MS.length) - 1] ?? 0;
    if (env.now() - episode.startedAt + delay > windowMs) {
      silence();
      env.expire();
      return;
    }
    const timer = state.timer;
    env.later(() => {
      if (state.timer !== timer) return;
      if (env.mayRing()) attempt();
      else silence();
    }, delay);
  };

  const begin = (): void => {
    if (state.episode !== null) return;
    state.episode = { startedAt: env.now(), unsubscribe: env.online(attempt), failures: 0, loading: false, said: false };
  };

  function retryNow(): void {
    begin();
    attempt();
  }

  /* Une fin de sonnerie réveille aussi (`call-transport.ts`) : l'échec déjà dit part sans attendre la retente. */
  return () => {
    if (state.episode === null) return retryNow();
    if (state.episode.said && !env.mayRing()) silence();
  };
}
