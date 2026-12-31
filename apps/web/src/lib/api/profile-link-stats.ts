import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';
import { PROFILE_LINK_VISIT_SERIES_DAYS, type ProfileLinkVisitPoint, type ProfileLinkVisitStats } from '@meeshy/shared/utils/profile-link-visits';

import { unwrap } from './client';
import type { DataSource } from './config';
import type { ApiResult, HttpTransport } from './http';

/**
 * **LES VISITES DE MON LIEN DE PROFIL** (#19341) — `GET /users/me/profile-link/stats` (#19206), un agrégat par jour,
 * sans visiteur nommé. Un 404 (lecteur sans compte, ou serveur plus ancien) rend `null` : le billet se tait. Une
 * charge illisible est un échec, jamais un zéro réparé.
 */
export type ProfileLinkStatsDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export const PROFILE_LINK_STATS_QUERY_KEY = ['profile-link-stats', 'mine'] as const;
export const PROFILE_LINK_STATS_STALE_TIME = 5 * 60_000;

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

const isPoint = (value: unknown): value is ProfileLinkVisitPoint =>
  typeof value === 'object' && value !== null && 'day' in value && typeof value.day === 'string' && 'visits' in value && isCount(value.visits);

export function decodeProfileLinkStats(raw: unknown): ProfileLinkVisitStats | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { today, month, series } = raw as { readonly today?: unknown; readonly month?: unknown; readonly series?: unknown };
  if (!isCount(today) || !isCount(month) || !Array.isArray(series) || series.length !== PROFILE_LINK_VISIT_SERIES_DAYS) return null;
  return series.every(isPoint) ? { today, month, series: series.map(({ day, visits }) => ({ day, visits })) } : null;
}

export async function loadProfileLinkStats(params: ProfileLinkStatsDeps & { readonly signal?: AbortSignal | undefined }): Promise<ApiResult<ProfileLinkVisitStats | null>> {
  if (__FIXTURES__ && params.source === 'fixtures') {
    const { fixtureProfileLinkStats } = await import('./fixtures-link-families');
    return { ok: true, data: fixtureProfileLinkStats() };
  }
  const result = await params.transport.request<unknown>({ method: 'GET', path: usersEndpoints.meProfileLinkStats, ...(params.signal === undefined ? {} : { signal: params.signal }) });
  if (!result.ok) return result.status === 404 ? { ok: true, data: null } : result;
  const stats = decodeProfileLinkStats(result.data);
  return stats === null ? { ok: false, status: 0, error: 'visites du lien de profil illisibles' } : { ok: true, data: stats };
}

export function profileLinkStatsQueryOptions(deps: ProfileLinkStatsDeps) {
  return {
    queryKey: PROFILE_LINK_STATS_QUERY_KEY,
    staleTime: PROFILE_LINK_STATS_STALE_TIME,
    queryFn: async ({ signal }: { readonly signal?: AbortSignal | undefined }) => unwrap(await loadProfileLinkStats({ ...deps, signal })),
  };
}
