/**
 * Le contrat du défi de groupe (#21062) : une table de routes et un code de refus À PART, que les miroirs Swift et
 * Kotlin de `GAME_ROUTES` et `GAME_ERROR_CODES` ne comptent pas ; une charge qui ne nomme ni ne date personne.
 */
import { describe, expect, it } from 'vitest';

import {
  GAME_ERROR_CODES,
  GAME_GROUP_CHALLENGE_ERROR_CODES,
  GAME_GROUP_CHALLENGE_ROUTES,
  GAME_GROUP_CHALLENGE_ROUTE_METHODS,
  GAME_ROUTES,
  gameGroupChallengeChoosePath,
  gameGroupChallengeWeekPath,
  groupChallengeChooseRequestSchema,
  groupChallengeWeekResponseSchema,
} from '../../types/game.js';

const week = (over: Record<string, unknown> = {}) => ({
  weekKey: '2026-11-30',
  eligible: true,
  proposals: [{ key: 'group-voice', partTarget: 3, commonTarget: 6 }],
  chosen: null,
  ...over,
});

describe('GAME_GROUP_CHALLENGE_ROUTES — une table à part', () => {
  it('deux routes neuves, absentes de GAME_ROUTES', () => {
    expect(GAME_GROUP_CHALLENGE_ROUTES).toEqual({
      week: '/me/game/group-challenges/:conversationId',
      choose: '/me/game/group-challenges/:conversationId/choose',
    });
    expect(GAME_GROUP_CHALLENGE_ROUTE_METHODS).toEqual({ week: 'GET', choose: 'POST' });
    expect(Object.values(GAME_ROUTES)).not.toEqual(expect.arrayContaining(Object.values(GAME_GROUP_CHALLENGE_ROUTES)));
  });

  it('l’identifiant de conversation reste dans son segment', () => {
    expect(gameGroupChallengeWeekPath('65a1b2c3d4e5f60718293a4b')).toBe('/me/game/group-challenges/65a1b2c3d4e5f60718293a4b');
    expect(gameGroupChallengeChoosePath('../x?y')).toBe('/me/game/group-challenges/..%2Fx%3Fy/choose');
  });

  it('le code de refus n’entre pas dans GAME_ERROR_CODES, que Swift et Kotlin comparent à leur énumération', () => {
    expect(GAME_GROUP_CHALLENGE_ERROR_CODES.notAllowed).toBe('GROUP_CHALLENGE_NOT_ALLOWED');
    expect(Object.values(GAME_ERROR_CODES)).not.toContain('GROUP_CHALLENGE_NOT_ALLOWED');
  });
});

describe('la semaine du défi telle que la passerelle la sert', () => {
  it('se lit', () => {
    expect(groupChallengeWeekResponseSchema.parse(week())).toEqual(week());
    expect(groupChallengeWeekResponseSchema.parse(week({ chosen: { key: 'group-voice', partTarget: 3, commonTarget: 6 } })).chosen?.key).toBe(
      'group-voice',
    );
  });

  it('ne garde rien qui nomme ou date un membre', () => {
    const parsed = groupChallengeWeekResponseSchema.parse(week({ chosenBy: 'u1', chosenAt: '2026-11-30T08:00:00.000Z' }));
    expect(parsed).not.toHaveProperty('chosenBy');
    expect(parsed).not.toHaveProperty('chosenAt');
  });

  it('sert l’avancée du défi retenu sans nommer ni dater un membre (#21145), et se lit sans elle', () => {
    const progress = { total: 4, mine: 3, commonTarget: 6, done: false, sign: false };
    const parsed = groupChallengeWeekResponseSchema.parse(
      week({ chosen: { key: 'group-voice', partTarget: 3, commonTarget: 6 }, progress: { ...progress, parts: { u1: 3 }, lastAt: '2026-11-30T08:00:00.000Z' } }),
    );
    expect(parsed.progress).toEqual(progress);
    expect(groupChallengeWeekResponseSchema.parse(week({ progress: null })).progress).toBeNull();
    expect(groupChallengeWeekResponseSchema.parse(week())).not.toHaveProperty('progress');
  });

  it('le choix exige un requestId et une clé de défi', () => {
    expect(groupChallengeChooseRequestSchema.safeParse({ requestId: 'req-00001', templateKey: 'group-voice' }).success).toBe(true);
    expect(groupChallengeChooseRequestSchema.safeParse({ templateKey: 'group-voice' }).success).toBe(false);
    expect(groupChallengeChooseRequestSchema.safeParse({ requestId: 'req-00001', templateKey: '' }).success).toBe(false);
  });
});
