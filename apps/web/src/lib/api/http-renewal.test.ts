import { describe, expect, test } from 'bun:test';

import { createHttpTransport, type Credential, type HttpRenewal } from './http';
import type { RenewalOutcome } from './session-renewal';

/**
 * LE TRANSPORT ET LE RENOUVELLEMENT (#23996) — un 401 sur le jeton du compte
 * courant vaut UN renouvellement puis UN rejeu ; il ne ferme plus la session.
 */

type Recorded = { readonly path: string; readonly authorization: string | null; readonly sessionToken: string | null };

function scriptedFetch(respond: (call: Recorded, index: number) => { readonly status: number; readonly body?: unknown }) {
  const calls: Recorded[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const call: Recorded = { path: String(input), authorization: headers.Authorization ?? null, sessionToken: headers['X-Session-Token'] ?? null };
    calls.push(call);
    const { status, body } = respond(call, calls.length - 1);
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { impl, calls };
}

const OK = { status: 200, body: { success: true, data: { ok: true } } };
const EXPIRED_401 = { status: 401, body: { success: false, error: 'Token expiré' } };

function setup({
  outcome,
  respond,
  due = false,
  credentialKind = 'registered',
}: {
  readonly outcome: RenewalOutcome;
  readonly respond: Parameters<typeof scriptedFetch>[0];
  readonly due?: boolean;
  readonly credentialKind?: Credential['kind'];
}) {
  const state = { token: 'jwt-old', identity: 'u:ada', isDue: due };
  const renewals: string[] = [];
  const unauthorized: unknown[] = [];
  const freshens: number[] = [];
  const renewal: HttpRenewal = {
    isDue: () => state.isDue,
    ensureFresh: async () => {
      freshens.push(1);
      state.isDue = false;
      state.token = 'jwt-new';
    },
    renewAfterRefusal: async (presented, _owner, replayed) => {
      if (replayed === true) return null;
      renewals.push(presented);
      if (outcome === 'renewed') state.token = 'jwt-new';
      if (outcome === 'abandoned') state.identity = 'u:bob';
      return outcome;
    },
  };
  const { impl, calls } = scriptedFetch(respond);
  const transport = createHttpTransport({
    base: '',
    fetchImpl: impl,
    credential: () => (credentialKind === 'registered' ? { kind: 'registered', token: state.token } : { kind: 'anonymous', sessionToken: 'anon_1' }),
    identity: () => state.identity,
    onUnauthorized: (refusal) => unauthorized.push(refusal),
    renewal,
  });
  return { transport, calls, renewals, unauthorized, freshens, state };
}

describe('createHttpTransport — un 401 renouvelle puis rejoue', () => {
  test('le jeton refusé est renouvelé UNE fois et la requête rejouée UNE fois avec le jeton neuf', async () => {
    const { transport, calls, renewals, unauthorized } = setup({
      outcome: 'renewed',
      respond: (call) => (call.authorization === 'Bearer jwt-old' ? EXPIRED_401 : OK),
    });

    const result = await transport.request({ method: 'POST', path: '/api/v1/messages', body: { content: 'bonjour' } });

    expect(result).toMatchObject({ ok: true, data: { ok: true } });
    expect(calls.map((call) => call.authorization)).toEqual(['Bearer jwt-old', 'Bearer jwt-new']);
    expect(renewals).toEqual(['jwt-old']);
    expect(unauthorized).toEqual([]);
  });

  test('le rejeu refusé à son tour ne boucle pas : la session se ferme comme avant', async () => {
    const { transport, calls, renewals, unauthorized } = setup({ outcome: 'renewed', respond: () => EXPIRED_401 });

    const result = await transport.request({ method: 'GET', path: '/api/v1/conversations' });

    expect(result).toMatchObject({ ok: false, status: 401 });
    expect(calls.length).toBe(2);
    expect(renewals.length).toBe(1);
    expect(unauthorized).toEqual([{ status: 401 }]);
  });

  test('renouvellement REFUSÉ : pas de rejeu, et le transport ne ferme pas une seconde fois ce que le refus a fermé', async () => {
    const { transport, calls, unauthorized } = setup({ outcome: 'refused', respond: () => EXPIRED_401 });

    const result = await transport.request({ method: 'GET', path: '/api/v1/conversations' });

    expect(result).toMatchObject({ ok: false, status: 401 });
    expect(calls.length).toBe(1);
    expect(unauthorized).toEqual([]);
  });

  test('hors ligne, panne ou délai au renouvellement : la session est GARDÉE, la requête rend son échec', async () => {
    const { transport, calls, unauthorized } = setup({ outcome: 'kept', respond: () => EXPIRED_401 });

    const result = await transport.request({ method: 'GET', path: '/api/v1/conversations' });

    expect(result).toMatchObject({ ok: false, status: 401 });
    expect(calls.length).toBe(1);
    expect(unauthorized).toEqual([]);
  });

  test('le compte a changé pendant le renouvellement : la réponse ne se résout jamais sous le suivant', async () => {
    const { transport, calls, unauthorized } = setup({ outcome: 'abandoned', respond: () => EXPIRED_401 });

    const settled = await Promise.race([
      transport.request({ method: 'GET', path: '/api/v1/conversations' }).then(() => 'résolue'),
      new Promise((resolve) => setTimeout(() => resolve('en attente'), 20)),
    ]);

    expect(settled).toBe('en attente');
    expect(calls.length).toBe(1);
    expect(unauthorized).toEqual([]);
  });
});

describe('createHttpTransport — ce qui ne se renouvelle pas', () => {
  test('l’invité d’un lien : son 401 ferme son accès comme avant, sans renouvellement', async () => {
    const { transport, renewals, unauthorized, calls } = setup({ outcome: 'renewed', credentialKind: 'anonymous', respond: () => EXPIRED_401 });

    await transport.request({ method: 'GET', path: '/api/v1/links/x/messages' });

    expect(renewals).toEqual([]);
    expect(calls.length).toBe(1);
    expect(unauthorized.length).toBe(1);
  });

  test('un appel au crédential FORCÉ n’appartient pas à la session : ni renouvellement ni fermeture', async () => {
    const { transport, renewals, unauthorized } = setup({ outcome: 'renewed', respond: () => EXPIRED_401 });

    await transport.request({ method: 'POST', path: '/api/v1/auth/refresh', credential: null, body: { token: 'jwt-old' } });

    expect(renewals).toEqual([]);
    expect(unauthorized).toEqual([]);
  });

  test('un appel qui nomme lui-même son identité (la déconnexion) n’est pas rejoué', async () => {
    const { transport, renewals, calls } = setup({ outcome: 'renewed', respond: () => EXPIRED_401 });

    await transport.request({ method: 'POST', path: '/api/v1/auth/logout', headers: { 'X-Session-Token': 'sess-ada' } });

    expect(renewals).toEqual([]);
    expect(calls.length).toBe(1);
  });

  test('un 401 « compte supprimé » ne se renouvelle pas : le compte part', async () => {
    const { transport, renewals, unauthorized } = setup({
      outcome: 'renewed',
      respond: () => ({ status: 401, body: { success: false, error: 'Compte supprimé', code: 'ACCOUNT_DELETED', accountId: 'ada' } }),
    });

    await transport.request({ method: 'GET', path: '/api/v1/conversations' });

    expect(renewals).toEqual([]);
    expect(unauthorized.length).toBe(1);
  });

  test('un 403 ou un 500 ne disent rien du jeton', async () => {
    const forbidden = setup({ outcome: 'renewed', respond: () => ({ status: 403, body: { success: false, error: 'Interdit' } }) });
    await forbidden.transport.request({ method: 'GET', path: '/api/v1/admin' });
    expect(forbidden.renewals).toEqual([]);
  });
});

describe('createHttpTransport — avant la requête', () => {
  test('un jeton dû est renouvelé AVANT de partir : la requête porte le jeton neuf, sans 401', async () => {
    const { transport, calls, freshens } = setup({ outcome: 'renewed', due: true, respond: () => OK });

    await transport.request({ method: 'GET', path: '/api/v1/conversations' });

    expect(freshens.length).toBe(1);
    expect(calls.map((call) => call.authorization)).toEqual(['Bearer jwt-new']);
  });

  test('un jeton qui n’est pas dû part dans le tour : aucun renouvellement, aucune attente', () => {
    const { transport, calls, freshens } = setup({ outcome: 'renewed', respond: () => OK });

    void transport.request({ method: 'GET', path: '/api/v1/conversations' });

    expect(calls.length).toBe(1);
    expect(freshens).toEqual([]);
  });

  test('un appel au crédential forcé ne déclenche pas le renouvellement d’avant-requête', async () => {
    const { transport, freshens } = setup({ outcome: 'renewed', due: true, respond: () => OK });

    await transport.request({ method: 'POST', path: '/api/v1/auth/refresh', credential: null });

    expect(freshens).toEqual([]);
  });
});

describe('createHttpTransport — le rejeu refusé relit une fois avant de fermer', () => {
  function replaying(second: RenewalOutcome | null) {
    const state = { token: 'jwt-old' };
    const asked: { readonly presented: string; readonly replayed: boolean }[] = [];
    const unauthorized: unknown[] = [];
    const { impl, calls } = scriptedFetch((call) => (call.authorization === 'Bearer jwt-newest' ? OK : EXPIRED_401));
    const transport = createHttpTransport({
      base: '',
      fetchImpl: impl,
      credential: () => ({ kind: 'registered', token: state.token }),
      identity: () => 'u:ada',
      onUnauthorized: (refusal) => unauthorized.push(refusal),
      renewal: {
        isDue: () => false,
        ensureFresh: async () => undefined,
        renewAfterRefusal: async (presented, _owner, replayed) => {
          asked.push({ presented, replayed: replayed === true });
          if (replayed !== true) {
            state.token = 'jwt-new';
            return 'renewed';
          }
          if (second === 'renewed') state.token = state.token === 'jwt-new' ? 'jwt-newest' : 'jwt-again';
          return second;
        },
      },
    });
    return { transport, calls, asked, unauthorized };
  }

  test('le second 401 fait relire : un jeton adopté rejoue une dernière fois, la session reste', async () => {
    const { transport, calls, asked, unauthorized } = replaying('renewed');

    const result = await transport.request({ method: 'GET', path: '/x' });

    expect(result.ok).toBe(true);
    expect(calls.map((call) => call.authorization)).toEqual(['Bearer jwt-old', 'Bearer jwt-new', 'Bearer jwt-newest']);
    expect(asked).toEqual([
      { presented: 'jwt-old', replayed: false },
      { presented: 'jwt-new', replayed: true },
    ]);
    expect(unauthorized).toEqual([]);
  });

  test('rien à adopter : la session se ferme, comme avant, sans troisième envoi', async () => {
    const { transport, calls, unauthorized } = replaying(null);

    const result = await transport.request({ method: 'GET', path: '/x' });

    expect(result).toMatchObject({ ok: false, status: 401 });
    expect(calls).toHaveLength(2);
    expect(unauthorized).toHaveLength(1);
  });

  test('la relecture n’a lieu qu’une fois : un troisième 401 ferme la session', async () => {
    const state = { token: 'jwt-old' };
    const unauthorized: unknown[] = [];
    const { impl, calls } = scriptedFetch(() => EXPIRED_401);
    const transport = createHttpTransport({
      base: '',
      fetchImpl: impl,
      credential: () => ({ kind: 'registered', token: state.token }),
      identity: () => 'u:ada',
      onUnauthorized: (refusal) => unauthorized.push(refusal),
      renewal: {
        isDue: () => false,
        ensureFresh: async () => undefined,
        renewAfterRefusal: async () => {
          state.token = `${state.token}+`;
          return 'renewed';
        },
      },
    });

    expect(await transport.request({ method: 'GET', path: '/x' })).toMatchObject({ ok: false, status: 401 });
    expect(calls).toHaveLength(3);
    expect(unauthorized).toHaveLength(1);
  });
});
