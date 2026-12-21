import * as adminEndpoints from '@meeshy/shared/api/endpoints/admin';
import { RATE_LIMIT_RESET_ALL_CONFIRMATION, type RateLimitResetReport } from '@meeshy/shared/types/admin-rate-limits';

import { asRecord, type AdminDeps } from './admin';
import type { ApiResult } from './http';

/**
 * **REMETTRE À ZÉRO LES LIMITES DE DÉBIT** (#24173) — `POST admin.rateLimitsUsersByUserIdReset`
 * (les limites d'UN compte) et `POST admin.rateLimitsReset` (toutes celles de l'application,
 * confirmation `all`). Rang d'administration côté passerelle, journalisé.
 *
 * Le compte rendu se décode à la main (aucun Zod dans le chunk d'administration) : un compte
 * illisible vaut zéro, une famille illisible est écartée — l'écran ne fabrique aucun chiffre.
 */

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);

export function decodeRateLimitReport(raw: unknown, scope: RateLimitResetReport['scope']): RateLimitResetReport {
  const data = asRecord(raw);
  const families = asRecord(data?.families) ?? {};
  return {
    scope,
    deleted: count(data?.deleted),
    families: Object.fromEntries(Object.entries(families).filter(([, value]) => count(value) > 0).map(([name, value]) => [name, count(value)])),
    truncated: data?.truncated === true,
  };
}

const withReason = (reason: string | null | undefined) => (reason === null || reason === undefined || reason.trim() === '' ? {} : { reason: reason.trim() });

export async function resetUserRateLimits(
  params: AdminDeps & { readonly userId: string; readonly reason?: string | null },
): Promise<ApiResult<RateLimitResetReport>> {
  const result = await params.transport.request<unknown>({
    method: 'POST',
    path: adminEndpoints.rateLimitsUsersByUserIdReset(params.userId),
    body: withReason(params.reason),
  });
  return result.ok ? { ok: true, data: decodeRateLimitReport(result.data, 'user') } : result;
}

export async function resetAllRateLimits(params: AdminDeps & { readonly reason?: string | null }): Promise<ApiResult<RateLimitResetReport>> {
  const result = await params.transport.request<unknown>({
    method: 'POST',
    path: adminEndpoints.rateLimitsReset,
    body: { confirm: RATE_LIMIT_RESET_ALL_CONFIRMATION, ...withReason(params.reason) },
  });
  return result.ok ? { ok: true, data: decodeRateLimitReport(result.data, 'all') } : result;
}
