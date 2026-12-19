import { describe, expect, test } from 'bun:test';

import {
  createTurnCredentials,
  FALLBACK_STUN_SERVERS,
  iceServersOrFallback,
  TURN_DEFAULT_TTL_SECONDS,
  TURN_MIN_REFRESH_SECONDS,
  TURN_REFRESH_MAX_ATTEMPTS,
  TURN_REFRESH_RETRY_SECONDS,
  turnRefreshDelaySeconds,
} from './engine-turn-credentials';

/**
 * LES IDENTIFIANTS TURN D'UN APPEL LONG (#24464, #8044) — ils expirent ; la
 * passerelle donne le TTL, le client demande les frais à 80 % de sa vie, veille
 * 8 s la réponse (aucun accusé), et ne s'en laisse pas détourner par une liste
 * vide. Les lois sont celles d'iOS (`CallTurnCredentials`, `CallReliabilityPolicy`).
 */

const TURN: readonly RTCIceServer[] = [{ urls: 'turn:turn.example', username: 'u', credential: 'c' }];

function rig() {
  let clock = 0;
  let next = 1;
  const timers = new Map<number, { readonly fn: () => void; readonly at: number }>();
  const requests: string[] = [];
  const credentials = createTurnCredentials({
    schedule: (fn, ms) => {
      const id = next++;
      timers.set(id, { fn, at: clock + ms });
      return id;
    },
    cancel: (handle) => void timers.delete(handle as number),
    request: (callId) => void requests.push(callId),
  });
  const advance = (ms: number): void => {
    clock += ms;
    for (const [id, timer] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at <= clock) {
        timers.delete(id);
        timer.fn();
      }
    }
  };
  return { credentials, requests, advance, pending: () => timers.size };
}

describe('turnRefreshDelaySeconds', () => {
  test('80 % du TTL de la passerelle', () => expect(turnRefreshDelaySeconds(1_000)).toBe(800));
  test('un TTL dégénéré (0, négatif, court) retombe au plancher de 30 s', () => {
    expect(turnRefreshDelaySeconds(0)).toBe(TURN_MIN_REFRESH_SECONDS);
    expect(turnRefreshDelaySeconds(-5)).toBe(TURN_MIN_REFRESH_SECONDS);
    expect(turnRefreshDelaySeconds(10)).toBe(TURN_MIN_REFRESH_SECONDS);
  });
  test('un TTL inconnu vaut le défaut de 24 h', () => expect(turnRefreshDelaySeconds(null)).toBe(TURN_DEFAULT_TTL_SECONDS * 0.8));
});

describe('iceServersOrFallback', () => {
  test('une liste vide rend le repli STUN, jamais une liste vide', () => {
    expect(iceServersOrFallback([])).toBe(FALLBACK_STUN_SERVERS);
    expect(FALLBACK_STUN_SERVERS.length).toBeGreaterThan(0);
    expect(FALLBACK_STUN_SERVERS.every((server) => String(server.urls).startsWith('stun:'))).toBe(true);
  });
  test('une liste reçue est gardée telle quelle', () => expect(iceServersOrFallback(TURN)).toBe(TURN));
});

describe('l’échéance périodique', () => {
  test('la demande part à 80 % du TTL, pas avant', () => {
    const { credentials, requests, advance } = rig();
    credentials.adopt('call-1', TURN, 1_000);
    advance(799_999);
    expect(requests).toEqual([]);
    advance(1);
    expect(requests).toEqual(['call-1']);
  });

  test('sans TTL, le défaut de 24 h s’applique', () => {
    const { credentials, requests, advance } = rig();
    credentials.adopt('call-1', TURN, null);
    advance(TURN_DEFAULT_TTL_SECONDS * 800 - 1);
    expect(requests).toEqual([]);
    advance(1);
    expect(requests).toEqual(['call-1']);
  });

  test('un accusé qui tait le TTL garde le dernier que la passerelle a dit, pas le défaut', () => {
    const { credentials, requests, advance } = rig();
    credentials.adopt('call-1', TURN, 1_000);
    credentials.adopt('call-1', TURN, null);
    advance(800_000);
    expect(requests).toEqual(['call-1']);
  });

  test('un appel arrêté oublie le TTL de la passerelle', () => {
    const { credentials, requests, advance } = rig();
    credentials.adopt('call-1', TURN, 1_000);
    credentials.stop();
    credentials.adopt('call-2', TURN, null);
    advance(800_000);
    expect(requests).toEqual([]);
  });

  test('des serveurs rafraîchis réarment l’échéance sur le NOUVEAU TTL et lèvent la veille', () => {
    const { credentials, requests, advance, pending } = rig();
    credentials.adopt('call-1', TURN, 1_000);
    advance(800_000);
    credentials.adopt('call-1', TURN, 100);
    expect(pending()).toBe(1);
    advance(TURN_REFRESH_RETRY_SECONDS * 1_000);
    expect(requests).toEqual(['call-1']);
    advance(80_000);
    expect(requests).toEqual(['call-1', 'call-1']);
  });
});

describe('une liste vide', () => {
  test('est demandée TOUT DE SUITE, sans attendre l’échéance', () => {
    const { credentials, requests } = rig();
    credentials.adopt('call-1', [], null);
    expect(requests).toEqual(['call-1']);
  });

  test('reçue en RÉPONSE à une demande en vol, elle ne relance pas sur-le-champ : la veille relance à 8 s', () => {
    const { credentials, requests, advance } = rig();
    credentials.request('call-1');
    credentials.adopt('call-1', [], 600);
    expect(requests).toHaveLength(1);
    advance(TURN_REFRESH_RETRY_SECONDS * 1_000);
    expect(requests).toHaveLength(2);
  });
});

describe('la veille de la réponse', () => {
  test('8 s sans réponse : une nouvelle demande, trois demandes au plus', () => {
    const { credentials, requests, advance } = rig();
    credentials.request('call-1');
    expect(requests).toHaveLength(1);
    advance(TURN_REFRESH_RETRY_SECONDS * 1_000 - 1);
    expect(requests).toHaveLength(1);
    advance(1);
    expect(requests).toHaveLength(2);
    advance(TURN_REFRESH_RETRY_SECONDS * 1_000);
    expect(requests).toHaveLength(TURN_REFRESH_MAX_ATTEMPTS);
    advance(TURN_REFRESH_RETRY_SECONDS * 1_000);
    expect(requests).toHaveLength(TURN_REFRESH_MAX_ATTEMPTS);
  });

  test('les essais épuisés, le cycle est réarmé au plancher de 30 s et redemande', () => {
    const { credentials, requests, advance } = rig();
    credentials.request('call-1');
    for (let tick = 0; tick < TURN_REFRESH_MAX_ATTEMPTS; tick += 1) advance(TURN_REFRESH_RETRY_SECONDS * 1_000);
    expect(requests).toHaveLength(TURN_REFRESH_MAX_ATTEMPTS);
    advance(TURN_MIN_REFRESH_SECONDS * 1_000);
    expect(requests).toHaveLength(TURN_REFRESH_MAX_ATTEMPTS + 1);
  });

  test('une réponse (adopt) éteint la veille', () => {
    const { credentials, requests, advance } = rig();
    credentials.request('call-1');
    credentials.adopt('call-1', TURN, 86_400);
    advance(TURN_REFRESH_RETRY_SECONDS * 1_000 * 5);
    expect(requests).toHaveLength(1);
  });

  test('une demande déjà en vol n’est pas doublée', () => {
    const { credentials, requests } = rig();
    credentials.request('call-1');
    credentials.request('call-1');
    expect(requests).toHaveLength(1);
  });

  test('stop() éteint l’échéance et la veille', () => {
    const { credentials, requests, advance, pending } = rig();
    credentials.adopt('call-1', TURN, 100);
    credentials.request('call-1');
    credentials.stop();
    expect(pending()).toBe(0);
    advance(10_000_000);
    expect(requests).toHaveLength(1);
  });
});
