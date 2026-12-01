import { describe, expect, test } from 'bun:test';

import { createPendingSessionClosures, type ClosureOutcome } from './pending-session-closures';
import type { PreservedSession } from './accounts';
import type { SessionStorage } from './session';

/**
 * UNE SESSION FERMÉE PAR L'APPAREIL L'EST AUSSI PAR LE SERVEUR, MÊME HORS
 * LIGNE (#21245, audit M2). La fermeture est notée — jeton ET origine —
 * avant d'être envoyée ; un échec réseau la garde, rejouée au retour du
 * réseau et au démarrage, et seulement face à SON origine. Un succès ou un
 * 401 de cette origine la solde.
 */

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const PRODUCTION = 'https://gate.meeshy.me';
const STAGING = 'https://gate.staging.meeshy.me';
const session = (token: string, expiresAt = NOW + 60_000): PreservedSession => ({ token, sessionToken: `s-${token}`, expiresAt });

function memoryStorage(): SessionStorage {
  const raw = new Map<string, string>();
  return {
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      raw.set(key, value);
    },
    removeItem: (key) => {
      raw.delete(key);
    },
  };
}

function gateway(initial: ClosureOutcome) {
  const state = { answer: initial };
  const sent: string[] = [];
  const close = async (closed: PreservedSession): Promise<ClosureOutcome> => {
    sent.push(closed.token);
    return state.answer;
  };
  return { state, sent, close };
}

const OFFLINE: ClosureOutcome = { ok: false, status: 0 };
const CLOSED: ClosureOutcome = { ok: true, status: 200 };

function closuresOn(storage: SessionStorage, origin: string, close: (s: PreservedSession) => Promise<ClosureOutcome>, now = () => NOW) {
  return createPendingSessionClosures({ storage, origin, now, close });
}

describe('une fermeture de session', () => {
  test('envoyée en ligne est soldée', async () => {
    const net = gateway(CLOSED);
    const closures = closuresOn(memoryStorage(), PRODUCTION, net.close);

    await closures.end(session('t1'));

    expect(net.sent).toEqual(['t1']);
    expect(closures.pending()).toEqual([]);
  });

  test('échouée hors ligne est gardée, puis rejouée au retour du réseau', async () => {
    const net = gateway(OFFLINE);
    const closures = closuresOn(memoryStorage(), PRODUCTION, net.close);

    await closures.end(session('t1'));
    expect(closures.pending().map((entry) => entry.token)).toEqual(['t1']);

    net.state.answer = CLOSED;
    await closures.replay();

    expect(net.sent).toEqual(['t1', 't1']);
    expect(closures.pending()).toEqual([]);
  });

  test('survit à un rechargement et se rejoue au démarrage', async () => {
    const storage = memoryStorage();
    await closuresOn(storage, PRODUCTION, gateway(OFFLINE).close).end(session('t1'));

    const net = gateway(CLOSED);
    await closuresOn(storage, PRODUCTION, net.close).replay();

    expect(net.sent).toEqual(['t1']);
  });

  test('un 401 de son origine la solde : la session n’existe plus', async () => {
    const net = gateway({ ok: false, status: 401 });
    const closures = closuresOn(memoryStorage(), PRODUCTION, net.close);

    await closures.end(session('t1'));

    expect(closures.pending()).toEqual([]);
  });

  test('une panne du serveur la garde', async () => {
    const closures = closuresOn(memoryStorage(), PRODUCTION, gateway({ ok: false, status: 503 }).close);

    await closures.end(session('t1'));

    expect(closures.pending().map((entry) => entry.token)).toEqual(['t1']);
  });

  test('n’est jamais rejouée face à une autre origine, qui ne l’efface pas', async () => {
    const storage = memoryStorage();
    await closuresOn(storage, PRODUCTION, gateway(OFFLINE).close).end(session('t1'));

    const staging = gateway(CLOSED);
    await closuresOn(storage, STAGING, staging.close).replay();

    expect(staging.sent).toEqual([]);
    const back = gateway(CLOSED);
    await closuresOn(storage, PRODUCTION, back.close).replay();
    expect(back.sent).toEqual(['t1']);
  });

  test('échue, elle part sans être envoyée : le serveur l’a déjà fermée', async () => {
    const storage = memoryStorage();
    await closuresOn(storage, PRODUCTION, gateway(OFFLINE).close).end(session('t1', NOW + 1000));

    const net = gateway(CLOSED);
    const later = closuresOn(storage, PRODUCTION, net.close, () => NOW + 2000);
    await later.replay();

    expect(net.sent).toEqual([]);
    expect(later.pending()).toEqual([]);
  });

  test('deux rejeux simultanés n’envoient la fermeture qu’une fois', async () => {
    const storage = memoryStorage();
    await closuresOn(storage, PRODUCTION, gateway(OFFLINE).close).end(session('t1'));
    const net = gateway(CLOSED);
    const closures = closuresOn(storage, PRODUCTION, net.close);

    await Promise.all([closures.replay(), closures.replay()]);

    expect(net.sent).toEqual(['t1']);
  });
});
