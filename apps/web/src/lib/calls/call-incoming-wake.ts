import { CALL_RING_TIMEOUT_MS } from '@meeshy/shared/types/call-rules';

/**
 * **UN APPEL ENTRANT DONT LE MOTEUR NE VIENT PAS SE RETENTE, PUIS SE DIT** (#25894) — le port d'appel garde en file tout
 * `call:*` arrivé avant le moteur et appelle `wake` ; l'`import()` du moteur peut échouer (déploiement, coupure brève) et
 * rien ne le rappelait avant un nouvel événement : l'appel ne sonnait jamais dans l'onglet. Ici, `wake` retente sur un
 * délai croissant tant que l'appel peut encore sonner (`CALL_RING_TIMEOUT_MS`, la sonnerie de la passerelle) ; passé ce
 * délai, l'échec est dit UNE fois, par le toast des gestes (`call-engine-failure-layer.tsx`) dont « Réessayer » relance
 * la retente. Sur iOS le moteur est dans le binaire : le cas n'existe pas.
 *
 * Module SANS le moteur : il vit dans le chunk de la connexion (`api/realtime.ts`), jamais dans `call_engine`.
 */
const RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000];

export type IncomingWakeEnv = {
  readonly load: () => Promise<unknown>;
  /** La file garde-t-elle encore un appel qui peut sonner ? */
  readonly mayRing: () => boolean;
  readonly fail: (retry: () => void) => void;
  readonly recovered: () => void;
  readonly now: () => number;
  readonly later: (run: () => void, ms: number) => void;
  readonly windowMs?: number;
};

export function createIncomingWake(env: IncomingWakeEnv): () => void {
  const windowMs = env.windowMs ?? CALL_RING_TIMEOUT_MS;
  const state = { running: false, said: false };
  const wake = (): void => {
    if (state.running) return;
    state.running = true;
    const startedAt = env.now();
    const attempt = (index: number): void => {
      env.load().then(
        () => {
          state.running = false;
          state.said = false;
          env.recovered();
        },
        () => {
          const delay = RETRY_DELAYS_MS[Math.min(index, RETRY_DELAYS_MS.length - 1)] ?? 0;
          if (!env.mayRing()) {
            state.running = false;
            return;
          }
          if (env.now() - startedAt + delay > windowMs) {
            state.running = false;
            if (state.said) return;
            state.said = true;
            env.fail(() => {
              state.said = false;
              wake();
            });
            return;
          }
          env.later(() => (env.mayRing() ? attempt(index + 1) : void (state.running = false)), delay);
        },
      );
    };
    attempt(0);
  };
  return wake;
}
