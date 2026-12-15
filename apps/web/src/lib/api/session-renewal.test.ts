import { describe, expect, test } from 'bun:test';

import { createHttpTransport, type ApiResult } from './http';
import { createSessionStore, type SessionStorage } from './session';
import { createSessionRenewer, refreshCallOver, sessionEndReasonOfRefusal, type RenewalCall, type RenewedSession } from './session-renewal';

/**
 * LE RENOUVELLEMENT DU JETON (#23996) — `POST /auth/refresh`, forme de
 * `services/gateway/src/routes/auth/magic-link.ts` : corps `{ token,
 * sessionToken }`, réponse `{ user, token, sessionToken, expiresIn }`, refus
 * 401 (`SESSION_REVOKED`, `ACCOUNT_DELETED`, `ACCOUNT_ACTIVATION_REQUIRED`) ou
 * 403 (`AGE_BELOW_MINIMUM`).
 */

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);

const segment = (value: unknown): string =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const jwt = (name: string, expiresAtMs: number): string => `${segment({ alg: 'HS256' })}.${segment({ name, exp: expiresAtMs / 1000 })}.s`;

const EXPIRED = jwt('ancien', NOW - 1_000);
const FRESH = jwt('neuf', NOW + 86_400_000);

function fakeStorage(): SessionStorage & { readonly raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return { raw, getItem: (key) => raw.get(key) ?? null, setItem: (key, value) => void raw.set(key, value), removeItem: (key) => void raw.delete(key) };
}

const served = (token: string): ApiResult<RenewedSession> => ({ ok: true, data: { token, sessionToken: 'sess-ada', expiresIn: 86_400 } });

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function setup({ token = EXPIRED, respond }: { readonly token?: string; readonly respond: RenewalCall }) {
  const storage = fakeStorage();
  const store = createSessionStore({ storage, now: () => NOW });
  store.getState().establish({ user: { id: 'u-ada', username: 'ada' }, token, sessionToken: 'sess-ada', expiresIn: 365 * 86_400 });
  const requests: Parameters<RenewalCall>[0][] = [];
  const refusals: { readonly status: number; readonly code?: string }[] = [];
  const refusedAccounts: string[] = [];
  let clock = NOW;
  const renewer = createSessionRenewer({
    store,
    now: () => clock,
    call: (request) => {
      requests.push(request);
      return respond(request);
    },
    onRefused: (refusal, userId) => {
      refusals.push(refusal);
      refusedAccounts.push(userId);
      store.getState().clearSession();
    },
  });
  return { store, storage, renewer, requests, refusals, refusedAccounts, advance: (ms: number) => (clock += ms) };
}

const tokenOf = (store: ReturnType<typeof createSessionStore>): string | null => {
  const session = store.getState().session;
  return session.status === 'authenticated' ? session.token : null;
};

describe('createSessionRenewer — avant la requête', () => {
  test('un jeton échu est renouvelé : la session tient le jeton neuf, sur le disque aussi', async () => {
    const { store, storage, renewer, requests } = setup({ respond: async () => served(FRESH) });

    expect(renewer.isDue()).toBe(true);
    await renewer.ensureFresh();

    expect(requests).toEqual([{ token: EXPIRED, sessionToken: 'sess-ada', userId: 'u-ada' }]);
    expect(tokenOf(store)).toBe(FRESH);
    expect(JSON.parse(storage.raw.get('meeshy.session') ?? '')).toMatchObject({ token: FRESH });
    expect(renewer.isDue()).toBe(false);
  });

  test('un jeton loin de son échéance ne déclenche aucun appel', async () => {
    const { renewer, requests } = setup({ token: FRESH, respond: async () => served(FRESH) });

    expect(renewer.isDue()).toBe(false);
    await renewer.ensureFresh();

    expect(requests).toEqual([]);
  });

  test('sans compte, rien n’est dû — ni un invité, ni un visiteur', () => {
    const store = createSessionStore({ storage: fakeStorage(), now: () => NOW });
    store.getState().establishGuest({ sessionToken: 'anon_1', guest: { participantId: null, nickname: 'x', conversationId: 'c', link: 'l', mayWrite: true } });
    const renewer = createSessionRenewer({ store, now: () => NOW, call: async () => served(FRESH), onRefused: () => undefined });

    expect(renewer.isDue()).toBe(false);
  });

  test('un jeton de session vide (reprise du legacy) ne voyage pas : le jeton seul est présenté', async () => {
    const store = createSessionStore({ storage: fakeStorage(), now: () => NOW });
    store.getState().establish({ user: { id: 'u-ada', username: 'ada' }, token: EXPIRED, sessionToken: '', expiresIn: 86_400 });
    const requests: unknown[] = [];
    const renewer = createSessionRenewer({
      store,
      now: () => NOW,
      call: async (request) => {
        requests.push(request);
        return { ok: true, data: { token: FRESH, expiresIn: 86_400 } };
      },
      onRefused: () => undefined,
    });

    await renewer.ensureFresh();

    expect(requests).toEqual([{ token: EXPIRED, userId: 'u-ada' }]);
    expect(tokenOf(store)).toBe(FRESH);
  });
});

describe('createSessionRenewer — un seul renouvellement en vol', () => {
  test('dix demandes simultanées font UN appel, et toutes reçoivent son verdict', async () => {
    const gate = deferred<ApiResult<RenewedSession>>();
    const { renewer, requests } = setup({ respond: () => gate.promise });

    const pending = Array.from({ length: 10 }, () => renewer.renewAfterRefusal(EXPIRED));
    gate.resolve(served(FRESH));

    expect(await Promise.all(pending)).toEqual(Array.from({ length: 10 }, () => 'renewed'));
    expect(requests.length).toBe(1);
  });

  test('un 401 qui arrive APRÈS le renouvellement rejoue avec le jeton tenu, sans second appel', async () => {
    const { renewer, requests } = setup({ respond: async () => served(FRESH) });
    await renewer.ensureFresh();

    expect(await renewer.renewAfterRefusal(EXPIRED)).toBe('renewed');
    expect(requests.length).toBe(1);
  });
});

describe('createSessionRenewer — le renouvellement appartient à une identité', () => {
  test('le compte change pendant le vol : le jeton d’Ada ne s’écrit pas chez Bob, et rien ne ferme sa session', async () => {
    const gate = deferred<ApiResult<RenewedSession>>();
    const { store, renewer, refusals } = setup({ respond: () => gate.promise });

    const pending = renewer.renewAfterRefusal(EXPIRED);
    store.getState().establish({ user: { id: 'u-bob', username: 'bob' }, token: 'jwt-bob', sessionToken: 'sess-bob', expiresIn: 86_400 });
    gate.resolve(served(FRESH));

    expect(await pending).toBe('abandoned');
    expect(store.getState().session).toMatchObject({ user: { id: 'u-bob' }, token: 'jwt-bob' });
    expect(refusals).toEqual([]);
  });

  test('le refus du jeton d’Ada, arrivé après le passage à Bob, ne ferme pas la session de Bob', async () => {
    const gate = deferred<ApiResult<RenewedSession>>();
    const { store, renewer, refusals } = setup({ respond: () => gate.promise });

    const pending = renewer.renewAfterRefusal(EXPIRED);
    store.getState().establish({ user: { id: 'u-bob', username: 'bob' }, token: 'jwt-bob', sessionToken: 'sess-bob', expiresIn: 86_400 });
    gate.resolve({ ok: false, status: 401, error: 'Session révoquée', code: 'SESSION_REVOKED' });

    expect(await pending).toBe('abandoned');
    expect(refusals).toEqual([]);
    expect(store.getState().session).toMatchObject({ user: { id: 'u-bob' } });
  });
});

describe('createSessionRenewer — seul un refus ferme la session', () => {
  for (const [name, refusal] of [
    ['401 SESSION_REVOKED', { status: 401, code: 'SESSION_REVOKED' }],
    ['401 ACCOUNT_DELETED', { status: 401, code: 'ACCOUNT_DELETED' }],
    ['401 ACCOUNT_ACTIVATION_REQUIRED', { status: 401, code: 'ACCOUNT_ACTIVATION_REQUIRED' }],
    ['403 AGE_BELOW_MINIMUM', { status: 403, code: 'AGE_BELOW_MINIMUM' }],
  ] as const) {
    test(`${name} ⇒ la session se ferme, avec son motif`, async () => {
      const { store, renewer, refusals, refusedAccounts } = setup({ respond: async () => ({ ok: false, error: 'refus', ...refusal }) });

      expect(await renewer.renewAfterRefusal(EXPIRED)).toBe('refused');
      expect(refusals).toEqual([refusal]);
      expect(refusedAccounts).toEqual(['u-ada']);
      expect(store.getState().session).toEqual({ status: 'anonymous' });
    });
  }

  for (const [name, failure] of [
    ['hors ligne', { status: 0 }],
    ['délai dépassé', { status: 0, code: 'TIMEOUT' }],
    ['500', { status: 500 }],
    ['503', { status: 503 }],
    ['429', { status: 429 }],
    ['403 sans code d’âge (un proxy, un pare-feu)', { status: 403 }],
    ['404', { status: 404 }],
  ] as const) {
    test(`${name} ⇒ la session est GARDÉE`, async () => {
      const { store, renewer, refusals } = setup({ respond: async () => ({ ok: false, error: 'panne', ...failure }) });

      expect(await renewer.renewAfterRefusal(EXPIRED)).toBe('kept');
      expect(refusals).toEqual([]);
      expect(tokenOf(store)).toBe(EXPIRED);
    });
  }

  test('une réponse sans jeton n’est pas un refus : la session est gardée', async () => {
    const { store, renewer } = setup({ respond: async () => ({ ok: true, data: { token: '', expiresIn: 86_400 } }) });

    expect(await renewer.renewAfterRefusal(EXPIRED)).toBe('kept');
    expect(tokenOf(store)).toBe(EXPIRED);
  });
});

describe('createSessionRenewer — une passerelle injoignable n’est pas rappelée avant chaque requête', () => {
  test('après un échec, le renouvellement d’avant-requête attend ; il reprend passé le délai', async () => {
    const { renewer, requests, advance } = setup({ respond: async () => ({ ok: false, status: 0, error: 'hors ligne' }) });

    await renewer.ensureFresh();
    expect(renewer.isDue()).toBe(false);
    await renewer.ensureFresh();
    expect(requests.length).toBe(1);

    advance(30_000);
    expect(renewer.isDue()).toBe(true);
  });

  test('un 401 relance le renouvellement même pendant l’attente : la passerelle vient de répondre', async () => {
    const { renewer, requests } = setup({ respond: async () => ({ ok: false, status: 503, error: 'panne' }) });

    await renewer.ensureFresh();
    await renewer.renewAfterRefusal(EXPIRED);

    expect(requests.length).toBe(2);
  });
});

describe('refreshCallOver — la forme de `POST /auth/refresh`', () => {
  test('le jeton voyage dans le CORPS, sans crédential de session : son 401 ne ferme rien par lui-même', async () => {
    const sent: unknown[] = [];
    const call = refreshCallOver(async (request) => {
      sent.push(request);
      return { ok: true, data: { token: FRESH, sessionToken: 'sess-ada', expiresIn: 86_400 } };
    });

    await call({ token: EXPIRED, sessionToken: 'sess-ada', userId: 'u-ada' });

    expect(sent).toEqual([{ method: 'POST', path: '/api/v1/auth/refresh', credential: null, body: { token: EXPIRED, sessionToken: 'sess-ada' } }]);
  });

  test('sans jeton de session, le corps ne porte que le jeton', async () => {
    const sent: { readonly body?: unknown }[] = [];
    const call = refreshCallOver(async (request) => {
      sent.push(request);
      return { ok: false, status: 0, error: 'hors ligne' };
    });

    await call({ token: EXPIRED, userId: 'u-ada' });

    expect(sent[0]?.body).toEqual({ token: EXPIRED });
  });
});

describe('sessionEndReasonOfRefusal — ce que l’écran de connexion expliquera', () => {
  for (const [refusal, reason] of [
    [{ status: 401, code: 'SESSION_REVOKED' }, 'session_expired'],
    [{ status: 401 }, 'session_expired'],
    [{ status: 401, code: 'ACCOUNT_DELETED' }, null],
    [{ status: 401, code: 'ACCOUNT_ACTIVATION_REQUIRED' }, null],
    [{ status: 403, code: 'AGE_BELOW_MINIMUM' }, null],
  ] as const) {
    test(`${JSON.stringify(refusal)} ⇒ ${String(reason)}`, () => {
      expect(sessionEndReasonOfRefusal(refusal)).toBe(reason);
    });
  }
});

describe('de bout en bout — le transport, le renouveleur et le magasin ensemble', () => {
  function wire(gateway: (path: string, authorization: string | null, body: unknown) => { readonly status: number; readonly body?: unknown } | 'offline') {
    const storage = fakeStorage();
    const store = createSessionStore({ storage, now: () => NOW });
    store.getState().establish({ user: { id: 'u-ada', username: 'ada' }, token: EXPIRED, sessionToken: 'sess-ada', expiresIn: 365 * 86_400 });
    const calls: { readonly path: string; readonly authorization: string | null }[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const call = { path: String(input), authorization: headers.Authorization ?? null };
      calls.push(call);
      const served = gateway(call.path, call.authorization, typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
      if (served === 'offline') throw new TypeError('Failed to fetch');
      return new Response(served.body === undefined ? null : JSON.stringify(served.body), { status: served.status });
    }) as typeof fetch;
    const closed: unknown[] = [];
    const transport = createHttpTransport({
      base: '',
      fetchImpl,
      credential: () => {
        const session = store.getState().session;
        return session.status === 'authenticated' ? { kind: 'registered', token: session.token } : null;
      },
      identity: () => {
        const session = store.getState().session;
        return session.status === 'authenticated' ? `u:${session.user.id}` : null;
      },
      onUnauthorized: () => store.getState().clearSession(),
      renewal: {
        isDue: () => renewer.isDue(),
        ensureFresh: () => renewer.ensureFresh(),
        renewAfterRefusal: (presented) => renewer.renewAfterRefusal(presented),
      },
    });
    const renewer = createSessionRenewer({
      store,
      now: () => NOW,
      call: refreshCallOver((request) => transport.request(request)),
      onRefused: (refusal) => {
        closed.push(refusal);
        store.getState().clearSession();
      },
    });
    return { store, transport, calls, closed };
  }

  const REFRESHED = { status: 200, body: { success: true, data: { user: { id: 'u-ada' }, token: FRESH, sessionToken: 'sess-ada', expiresIn: 86_400 } } };
  const LIST = { status: 200, body: { success: true, data: ['c-1'] } };
  const DENIED = { status: 401, body: { success: false, error: 'Token expiré' } };

  test('un jeton échu au démarrage : le renouvellement part d’abord, la requête suit sous le jeton neuf — aucun 401, la session tient', async () => {
    const { store, transport, calls } = wire((path, authorization) => {
      if (path === '/api/v1/auth/refresh') return REFRESHED;
      return authorization === `Bearer ${FRESH}` ? LIST : DENIED;
    });

    const result = await transport.request({ method: 'GET', path: '/api/v1/conversations' });

    expect(result).toMatchObject({ ok: true, data: ['c-1'] });
    expect(calls).toEqual([
      { path: '/api/v1/auth/refresh', authorization: null },
      { path: '/api/v1/conversations', authorization: `Bearer ${FRESH}` },
    ]);
    expect(tokenOf(store)).toBe(FRESH);
  });

  test('la session est révoquée : le refus du renouvellement la ferme, une seule fois', async () => {
    const { store, transport, closed } = wire((path) =>
      path === '/api/v1/auth/refresh' ? { status: 401, body: { success: false, error: 'Session révoquée', code: 'SESSION_REVOKED' } } : DENIED,
    );

    const result = await transport.request({ method: 'GET', path: '/api/v1/conversations' });

    expect(result).toMatchObject({ ok: false });
    expect(closed).toEqual([{ status: 401, code: 'SESSION_REVOKED' }]);
    expect(store.getState().session).toEqual({ status: 'anonymous' });
  });

  test('hors ligne : rien ne se ferme, le jeton reste pour le retour du réseau', async () => {
    const { store, transport, closed } = wire(() => 'offline');

    const result = await transport.request({ method: 'GET', path: '/api/v1/conversations' });

    expect(result).toMatchObject({ ok: false, status: 0 });
    expect(closed).toEqual([]);
    expect(tokenOf(store)).toBe(EXPIRED);
  });

  test('la passerelle en panne au renouvellement, puis un 401 sur la requête : la session est gardée', async () => {
    const { store, transport, closed } = wire((path) => (path === '/api/v1/auth/refresh' ? { status: 503, body: { success: false, error: 'panne' } } : DENIED));

    const result = await transport.request({ method: 'GET', path: '/api/v1/conversations' });

    expect(result).toMatchObject({ ok: false, status: 401 });
    expect(closed).toEqual([]);
    expect(tokenOf(store)).toBe(EXPIRED);
  });
});
