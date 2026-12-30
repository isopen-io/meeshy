import * as z from 'zod/mini';
import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';

import type { AffiliateTokensDeps } from './affiliate-tokens';
import { unwrap } from './client';
import type { ApiResult } from './http';

/**
 * **LE CODE DE PARRAINAGE DU COMPTE** (#6585) — `ref_…`, un par compte, ouvert
 * par la passerelle à sa première lecture. Il ne change jamais : une fois lu, il
 * se garde sans se relire. Les liens de campagne (`aff_…`) sont dans
 * `affiliate-tokens.ts`, et les deux s'ouvrent à la même adresse d'inscription.
 */
export const MY_REFERRAL_CODE_QUERY_KEY = ['users', 'me', 'referral-code'] as const;

const WireReferralCode = z.object({ referralCode: z.string().check(z.trim(), z.minLength(1)) });

export async function loadMyReferralCode(params: AffiliateTokensDeps & { readonly signal?: AbortSignal }): Promise<ApiResult<string>> {
  if (__FIXTURES__ && params.source === 'fixtures') {
    const { FIXTURE_REFERRAL_CODE } = await import('./fixtures-link-families');
    return { ok: true, data: FIXTURE_REFERRAL_CODE };
  }
  const result = await params.transport.request<unknown>({ method: 'GET', path: usersEndpoints.meReferralCode, ...(params.signal === undefined ? {} : { signal: params.signal }) });
  if (!result.ok) return result;
  const parsed = WireReferralCode.safeParse(result.data);
  return parsed.success ? { ok: true, data: parsed.data.referralCode } : { ok: false, status: 0, error: 'Code de parrainage illisible' };
}

export function myReferralCodeQueryOptions(deps: AffiliateTokensDeps) {
  return {
    queryKey: MY_REFERRAL_CODE_QUERY_KEY,
    staleTime: Infinity,
    queryFn: async ({ signal }: { readonly signal?: AbortSignal }) => unwrap(await loadMyReferralCode({ ...deps, ...(signal === undefined ? {} : { signal }) })),
  };
}
