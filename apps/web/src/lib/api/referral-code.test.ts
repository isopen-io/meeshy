import { describe, expect, test } from 'bun:test';

import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { loadMyReferralCode, myReferralCodeQueryOptions } from './referral-code';

type Replies = Readonly<Record<string, ApiResult<unknown>>>;

/** Répond selon `MÉTHODE chemin`, et garde la trace de CHAQUE appel. */
function fakeTransport(replies: Replies): { readonly transport: HttpTransport; readonly calls: () => readonly HttpRequest[] } {
  const calls: HttpRequest[] = [];
  const request = async (req: HttpRequest): Promise<ApiResult<unknown>> => {
    calls.push(req);
    return replies[`${req.method} ${req.path}`] ?? { ok: false, status: 404, error: `non prévu : ${req.method} ${req.path}` };
  };
  const transport = (async () => ({ ok: false, status: 0, error: 'jamais appelé' })) as unknown as HttpTransport;
  transport.request = request as HttpTransport['request'];
  return { transport, calls: () => calls };
}

const GET_CODE = `GET ${usersEndpoints.meReferralCode}`;

const gateway = (replies: Replies) => {
  const fake = fakeTransport(replies);
  return { ...fake, deps: { source: 'gateway' as const, transport: fake.transport } };
};

describe('loadMyReferralCode — le code intrinsèque du compte (#6585)', () => {
  test('un 200 bien formé rend le code', async () => {
    const { deps, calls } = gateway({ [GET_CODE]: { ok: true, data: { referralCode: 'ref_abc123' } } });

    const result = await loadMyReferralCode(deps);

    expect(result).toEqual({ ok: true, data: 'ref_abc123' });
    expect(calls().map((c) => `${c.method} ${c.path}`)).toEqual([GET_CODE]);
  });

  test('une charge sans `referralCode` rend illisible, pas un code vide', async () => {
    const { deps } = gateway({ [GET_CODE]: { ok: true, data: {} } });

    const result = await loadMyReferralCode(deps);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(0);
  });

  test('un `referralCode` vide est illisible, pas un code', async () => {
    const { deps } = gateway({ [GET_CODE]: { ok: true, data: { referralCode: '  ' } } });

    const result = await loadMyReferralCode(deps);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(0);
  });

  test('la fixture rend un code `ref_…`, sans réseau', async () => {
    const { transport, calls } = fakeTransport({});

    const result = await loadMyReferralCode({ source: 'fixtures', transport });

    expect(result).toEqual({ ok: true, data: 'ref_fixture' });
    expect(calls()).toHaveLength(0);
  });

  test('`staleTime` infini et clé stable : le code ne change jamais', async () => {
    const { deps } = gateway({ [GET_CODE]: { ok: true, data: { referralCode: 'ref_abc123' } } });
    const options = myReferralCodeQueryOptions(deps);

    expect(options.queryKey).toEqual(['users', 'me', 'referral-code']);
    expect(options.staleTime).toBe(Infinity);
    expect(await options.queryFn({})).toBe('ref_abc123');
  });
});
