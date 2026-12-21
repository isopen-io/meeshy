/**
 * **LES IDENTIFIANTS TURN D'UN APPEL LONG** (#24464, #8044) — ils expirent, et
 * coturn refuse de prolonger une allocation au-delà de l'échéance gravée dans
 * le nom d'utilisateur : sans rafraîchissement, un appel relayé perd son chemin
 * à l'horizon des identifiants. Les lois sont celles d'iOS
 * (`CallTurnCredentials`, `CallReliabilityPolicy.turnRefreshDelay`,
 * `QualityThresholds`) : la demande part à 80 % du TTL (celui de la passerelle,
 * jamais une constante) avec un plancher de 30 s ; `call:request-ice-servers`
 * n'a pas d'accusé, donc une veille de 8 s relance la demande, trois demandes au
 * plus par cycle, puis le cycle est réarmé au plancher.
 *
 * Module à part du moteur : il ne sait rien de la socket ni des liens, il reçoit
 * de quoi minuter et de quoi demander.
 */

export const TURN_DEFAULT_TTL_SECONDS = 86_400;
export const TURN_MIN_REFRESH_SECONDS = 30;
export const TURN_REFRESH_RETRY_SECONDS = 8;
export const TURN_REFRESH_MAX_ATTEMPTS = 3;

/** Le repli d'iOS (`IceServer.defaultServers`) : sans relais, la plupart des appels aboutissent encore, hors NAT symétrique. */
export const FALLBACK_STUN_SERVERS: readonly RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun6.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

/** Une liste vide ne se passe jamais telle quelle à une connexion : le repli STUN la remplace. */
export const iceServersOrFallback = (servers: readonly RTCIceServer[]): readonly RTCIceServer[] => (servers.length > 0 ? servers : FALLBACK_STUN_SERVERS);

/** 80 % du TTL ; un TTL dégénéré retombe au plancher plutôt que de désarmer le rafraîchissement. */
export const turnRefreshDelaySeconds = (ttlSeconds: number | null): number => Math.max(TURN_MIN_REFRESH_SECONDS, (ttlSeconds ?? TURN_DEFAULT_TTL_SECONDS) * 0.8);

export type TurnCredentialsDeps = {
  readonly schedule: (fn: () => void, ms: number) => unknown;
  readonly cancel: (handle: unknown) => void;
  /** Émet `call:request-ice-servers` (sans accusé). */
  readonly request: (callId: string) => void;
};

export type TurnCredentials = {
  /** Des serveurs viennent d'être reçus (accusé, rafraîchissement) : veille levée, échéance réarmée ; une liste vide se redemande aussitôt, sauf demande déjà en vol : sa veille la relancera, sans boucle sur une passerelle qui répond vide. Un TTL tu (l'accusé de jonction n'en porte pas) vaut le dernier que la passerelle a dit pour cet appel. */
  readonly adopt: (callId: string, servers: readonly RTCIceServer[], ttlSeconds: number | null) => void;
  /** Des identifiants frais, maintenant — avant une relance de reprise. Sans effet si une demande est déjà en vol. */
  readonly request: (callId: string) => void;
  readonly stop: () => void;
};

export function createTurnCredentials(deps: TurnCredentialsDeps): TurnCredentials {
  let periodic: unknown = null;
  let watchdog: unknown = null;
  let attempt = 0;
  let knownTtl: number | null = null;

  const clear = (handle: unknown): null => {
    if (handle !== null) deps.cancel(handle);
    return null;
  };

  const arm = (callId: string, ttlSeconds: number | null): void => {
    periodic = clear(periodic);
    watchdog = clear(watchdog);
    attempt = 0;
    periodic = deps.schedule(() => {
      periodic = null;
      request(callId);
    }, turnRefreshDelaySeconds(ttlSeconds) * 1_000);
  };

  const watch = (callId: string): void => {
    watchdog = deps.schedule(() => {
      watchdog = null;
      attempt += 1;
      if (attempt >= TURN_REFRESH_MAX_ATTEMPTS) {
        arm(callId, 0);
        return;
      }
      deps.request(callId);
      watch(callId);
    }, TURN_REFRESH_RETRY_SECONDS * 1_000);
  };

  function request(callId: string): void {
    if (watchdog !== null) return;
    periodic = clear(periodic);
    attempt = 0;
    deps.request(callId);
    watch(callId);
  }

  return {
    adopt: (callId, servers, ttlSeconds) => {
      knownTtl = ttlSeconds ?? knownTtl;
      if (servers.length === 0) {
        request(callId);
        return;
      }
      arm(callId, knownTtl);
    },
    request,
    stop: () => {
      periodic = clear(periodic);
      watchdog = clear(watchdog);
      attempt = 0;
      knownTtl = null;
    },
  };
}
