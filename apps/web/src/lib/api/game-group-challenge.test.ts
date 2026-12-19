import { describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from './conversations';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { chooseGroupChallenge, decodeGroupChallengeWeek, groupChallengeWeekQueryKey, loadGroupChallengeWeek } from './game-group-challenge';

/**
 * LE PORT DU DÉFI DE GROUPE (#21069) — `GET /me/game/group-challenges/:conversationId` et
 * `POST …/choose` (#21062). La charge se lit sous garde : une ligne illisible est écartée, une semaine
 * illisible est un échec, jamais un défi inventé.
 */

const offer = (key: string, partTarget: number, commonTarget: number) => ({ key, partTarget, commonTarget });

const week = (overrides: Record<string, unknown> = {}) => ({
  weekKey: '2026-11-30',
  eligible: true,
  proposals: [offer('group-messages', 20, 60), offer('group-voice', 3, 9), offer('group-reactions', 10, 30)],
  chosen: null,
  ...overrides,
});

const transportOf = (reply: ApiResult<unknown>) => {
  const calls: HttpRequest[] = [];
  const transport = (async () => reply) as unknown as HttpTransport;
  transport.request = (async (req: HttpRequest) => {
    calls.push(req);
    return reply;
  }) as HttpTransport['request'];
  const deps: ConversationsDeps = { source: 'gateway', transport };
  return { deps, calls };
};

describe('la semaine du défi se lit sous garde', () => {
  test('une semaine servie se lit telle quelle', () => {
    expect(decodeGroupChallengeWeek(week())).toEqual({
      weekKey: '2026-11-30',
      eligible: true,
      proposals: [offer('group-messages', 20, 60), offer('group-voice', 3, 9), offer('group-reactions', 10, 30)],
      chosen: null,
      progress: null,
    });
  });

  test('l’avancée du défi retenu se lit (#21154)', () => {
    const progress = { total: 4, mine: 2, commonTarget: 9, done: false, sign: false };
    expect(decodeGroupChallengeWeek(week({ chosen: offer('group-voice', 3, 9), progress }))?.progress).toEqual(progress);
  });

  test('une avancée illisible est absente, la semaine reste lisible', () => {
    const decoded = decodeGroupChallengeWeek(week({ chosen: offer('group-voice', 3, 9), progress: { total: 4, mine: -1, done: 'oui' } }));
    expect(decoded?.chosen).toEqual(offer('group-voice', 3, 9));
    expect(decoded?.progress).toBeNull();
  });

  test('le défi choisi se lit', () => {
    expect(decodeGroupChallengeWeek(week({ chosen: offer('group-voice', 3, 9) }))?.chosen).toEqual(offer('group-voice', 3, 9));
  });

  test('une proposition illisible est écartée, les autres restent', () => {
    const decoded = decodeGroupChallengeWeek(week({ proposals: [offer('group-messages', 20, 60), { key: '', partTarget: 1, commonTarget: 2 }, { key: 'x' }] }));
    expect(decoded?.proposals).toEqual([offer('group-messages', 20, 60)]);
  });

  test('une semaine sans clé ni drapeau est illisible', () => {
    expect(decodeGroupChallengeWeek({ proposals: [] })).toBeNull();
    expect(decodeGroupChallengeWeek(null)).toBeNull();
  });

  test('un choix illisible ne s’invente pas en défi', () => {
    expect(decodeGroupChallengeWeek(week({ chosen: { key: 'group-voice' } }))).toBeNull();
  });
});

describe('les deux appels suivent le catalogue', () => {
  test('la lecture appelle l’adresse du catalogue', async () => {
    const { deps, calls } = transportOf({ ok: true, data: week() });
    const result = await loadGroupChallengeWeek({ ...deps, conversationId: '65f0c0ffee0000000000abcd' });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/v1/me/game/group-challenges/65f0c0ffee0000000000abcd']);
    expect(result.ok && result.data.proposals.length).toBe(3);
  });

  test('une lecture illisible est un échec, pas une semaine vide', async () => {
    const { deps } = transportOf({ ok: true, data: { nope: true } });
    const result = await loadGroupChallengeWeek({ ...deps, conversationId: 'c1' });
    expect(result.ok).toBe(false);
  });

  test('le choix part avec sa clé d’idempotence et la clé du défi', async () => {
    const { deps, calls } = transportOf({ ok: true, data: week({ chosen: offer('group-voice', 3, 9) }) });
    const result = await chooseGroupChallenge({ ...deps, conversationId: 'c1', templateKey: 'group-voice', requestId: 'cid_0123456789' });
    expect(calls.map((c) => ({ method: c.method, path: c.path, body: c.body }))).toEqual([
      { method: 'POST', path: '/api/v1/me/game/group-challenges/c1/choose', body: { requestId: 'cid_0123456789', templateKey: 'group-voice' } },
    ]);
    expect(result.ok && result.data.chosen?.key).toBe('group-voice');
  });

  test('un refus remonte avec sa raison', async () => {
    const { deps } = transportOf({ ok: false, status: 409, error: 'refusé', code: 'GROUP_CHALLENGE_NOT_ALLOWED', reason: 'already-chosen' });
    const result = await chooseGroupChallenge({ ...deps, conversationId: 'c1', templateKey: 'group-voice', requestId: 'cid_0123456789' });
    expect(result.ok === false && result.reason).toBe('already-chosen');
  });

  test('la clé de cache est propre à la conversation', () => {
    expect(groupChallengeWeekQueryKey('c1')).toEqual(['game-group-challenge', 'c1']);
  });
});
