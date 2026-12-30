import { describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { loadProfileLinkStats, PROFILE_LINK_STATS_QUERY_KEY, profileLinkStatsQueryOptions } from './profile-link-stats';

/**
 * LES VISITES DE MON LIEN DE PROFIL (#19206) — `GET /api/v1/users/me/profile-link/stats` :
 * le compteur du billet « Mon lien » lit cet agrégat, jamais un nombre inventé.
 * Un lecteur sans compte reçoit le 404 générique : le port le rend `null`,
 * comme `loadShareLinkStats`, et non une erreur ni des zéros.
 */

function fakeTransport(result: ApiResult<unknown>) {
  const requests: HttpRequest[] = [];
  const transport = (async () => result) as unknown as HttpTransport;
  transport.request = (async (req: HttpRequest) => {
    requests.push(req);
    return result;
  }) as HttpTransport['request'];
  return { transport, requests };
}

const series = (visits: readonly number[] = Array.from({ length: 30 }, () => 0)) =>
  visits.map((count, index) => ({ day: `2026-11-${String(index + 1).padStart(2, '0')}`, visits: count }));

const served = () => ({ today: 57, month: 1719, series: series([...Array.from({ length: 29 }, () => 50), 57]) });

describe('loadProfileLinkStats — GET /api/v1/users/me/profile-link/stats', () => {
  test('lit la route du propriétaire et décode les trente jours', async () => {
    const { transport, requests } = fakeTransport({ ok: true, data: served() });
    const result = await loadProfileLinkStats({ source: 'gateway', transport });
    expect(requests.map((request) => [request.method, request.path])).toEqual([['GET', '/api/v1/users/me/profile-link/stats']]);
    expect(result.ok && result.data?.today).toBe(57);
    expect(result.ok && result.data?.month).toBe(1719);
    expect(result.ok && result.data?.series).toHaveLength(30);
  });

  test('404 : le lecteur n’a pas de compte — AUCUNE statistique, jamais une erreur ni des zéros', async () => {
    const { transport } = fakeTransport({ ok: false, status: 404, error: 'Not Found' });
    const result = await loadProfileLinkStats({ source: 'gateway', transport });
    expect(result).toEqual({ ok: true, data: null });
  });

  test('un autre refus reste un échec', async () => {
    const { transport } = fakeTransport({ ok: false, status: 500, error: 'boom' });
    const result = await loadProfileLinkStats({ source: 'gateway', transport });
    expect(result.ok).toBe(false);
  });

  test('une série qui n’a pas trente jours est rejetée, jamais réparée', async () => {
    const { transport } = fakeTransport({ ok: true, data: { today: 57, month: 1719, series: series(Array.from({ length: 29 }, () => 0)) } });
    const result = await loadProfileLinkStats({ source: 'gateway', transport });
    expect(result.ok).toBe(false);
  });

  test('un point sans visite entière, ou un compteur négatif, est rejeté', async () => {
    const badPoint = fakeTransport({ ok: true, data: { today: 57, month: 1719, series: series([...Array.from({ length: 29 }, () => 0), -1]) } });
    expect((await loadProfileLinkStats({ source: 'gateway', transport: badPoint.transport })).ok).toBe(false);
    const badTotal = fakeTransport({ ok: true, data: { today: '57', month: 1719, series: series() } });
    expect((await loadProfileLinkStats({ source: 'gateway', transport: badTotal.transport })).ok).toBe(false);
  });

  test('en fixtures, sans réseau : un compteur de trente jours, lisible par les témoins', async () => {
    const { transport, requests } = fakeTransport({ ok: false, status: 0, error: 'jamais appelé' });
    const result = await loadProfileLinkStats({ source: 'fixtures', transport });
    expect(requests).toHaveLength(0);
    expect(result.ok && result.data !== null && result.data.series).toHaveLength(30);
    expect(result.ok && result.data !== null && result.data.today >= 0 && result.data.month >= result.data.today).toBe(true);
  });

  test('la clé de cache est stable et la requête se lit par queryOptions', async () => {
    expect(PROFILE_LINK_STATS_QUERY_KEY).toEqual(['profile-link-stats', 'mine']);
    const { transport } = fakeTransport({ ok: true, data: served() });
    const options = profileLinkStatsQueryOptions({ source: 'gateway', transport });
    expect(options.queryKey).toEqual(PROFILE_LINK_STATS_QUERY_KEY);
    expect((await options.queryFn({ signal: undefined }))?.today).toBe(57);
  });
});
