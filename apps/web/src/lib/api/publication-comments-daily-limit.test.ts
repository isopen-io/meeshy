import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { VIEWER_ID } from '@/lib/api/fixtures-base';
import { commentDrafts } from '@/lib/comments/comment-draft';
import { unsentComments, unsentOf } from '@/lib/comments/unsent-comments';

import { replayUnsentComments } from './comment-replay';
import { postQueryKey } from './publication-detail';
import {
  COMMENT_DAILY_LIMIT_MESSAGE,
  commentFailureIsFinal,
  commentsQueryKey,
  flattenCommentPages,
  performComment,
  type CommentInfiniteData,
} from './publication-comments';
import { appQueryClient } from './query-client';

/**
 * #9670 — **UN COMMENTAIRE REFUSÉ PAR LA LIMITE DU JOUR NE S'ENVOIE PLUS EN BOUCLE.**
 *
 * La passerelle répond `429 DAILY_COMMENT_LIMIT` + `resetAt`. Classé par son
 * seul statut, ce refus passait pour une panne passagère : le commentaire
 * restait affiché « en attente », entrait dans la file de rejeu et se renvoyait
 * jusqu'à minuit, chaque fois refusé, sous « non confirmé ». iOS et Android le
 * disent ; le web le taisait.
 */
const author = { id: VIEWER_ID, username: 'moi', displayName: 'Moi', avatar: null };
const SCOPE = `u_${VIEWER_ID}`;
const JETON = { kind: 'registered' as const, token: 'jeton' };
const RESET_AT = '2026-12-07T23:00:00.000Z';

type Answer = { ok: true; status: number; data: unknown } | { ok: false; status: number; error: string; code?: string; resetAt?: string } | 'network';

const dailyLimit: Answer = { ok: false, status: 429, error: 'Vous avez fait tous les commentaires permis aujourd’hui.', code: 'DAILY_COMMENT_LIMIT', resetAt: RESET_AT };

function world(answers: Answer[]) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(commentsQueryKey('p1'), { pages: [{ comments: [], pagination: { limit: 20, hasMore: false, nextCursor: null } }], pageParams: [undefined] });
  queryClient.setQueryData(postQueryKey('p1'), { id: 'p1', commentCount: 0 });
  const calls: unknown[] = [];
  const transport = {
    request: async (request: unknown) => {
      calls.push(request);
      const answer = answers.shift() ?? 'network';
      if (answer === 'network') throw new Error('réseau');
      return answer;
    },
  };
  const owner = (scope: string) => (scope === SCOPE ? JETON : null);
  const deps = { source: 'gateway' as const, transport: transport as never, queryClient, owner };
  const rows = () => flattenCommentPages(queryClient.getQueryData<CommentInfiniteData>(commentsQueryKey('p1')));
  const count = () => queryClient.getQueryData<{ commentCount: number }>(postQueryKey('p1'))?.commentCount;
  return { deps, calls, rows, count };
}

beforeEach(() => {
  unsentComments.setState({ entries: [] });
});

afterEach(() => {
  unsentComments.getState().forgetScope(SCOPE);
  commentDrafts.set(SCOPE, 'p1', { text: '', pending: [] });
  appQueryClient.clear();
});

describe('commentFailureIsFinal — la limite du jour est un refus définitif, le limiteur global non', () => {
  test('429 DAILY_COMMENT_LIMIT ⇒ définitif', () => {
    expect(commentFailureIsFinal({ ok: false, status: 429, error: 'x', code: 'DAILY_COMMENT_LIMIT' })).toBe(true);
  });

  test('429 sans code de limite du jour ⇒ passager (rejouer peut aboutir)', () => {
    expect(commentFailureIsFinal({ ok: false, status: 429, error: 'x' })).toBe(false);
    expect(commentFailureIsFinal({ ok: false, status: 429, error: 'x', code: 'RATE_LIMITED' })).toBe(false);
  });

  test('409 MUTATION_IN_FLIGHT ⇒ jamais définitif ; 403 ⇒ définitif ; 503 ⇒ passager', () => {
    expect(commentFailureIsFinal({ ok: false, status: 409, error: 'x', code: 'MUTATION_IN_FLIGHT' })).toBe(false);
    expect(commentFailureIsFinal({ ok: false, status: 403, error: 'x' })).toBe(true);
    expect(commentFailureIsFinal({ ok: false, status: 503, error: 'x' })).toBe(false);
  });
});

describe('performComment — 429 DAILY_COMMENT_LIMIT (#9670)', () => {
  test('le commentaire est retiré, le compteur redescend, rien n’attend en file, et la limite est DITE avec son heure', async () => {
    const { deps, rows, count } = world([dailyLimit]);
    const result = await performComment({ postId: 'p1', content: 'Bonjour', author, deps });

    expect(result).toEqual({ ok: false, message: COMMENT_DAILY_LIMIT_MESSAGE, dailyLimit: { gesture: 'comment', resetAt: RESET_AT } });
    expect(rows()).toHaveLength(0);
    expect(count()).toBe(0);
    expect(unsentOf(unsentComments.getState(), SCOPE, 'p1')).toHaveLength(0);
  });

  test('une RÉPONSE refusée par la limite du jour ne part pas non plus en file', async () => {
    const { deps } = world([dailyLimit]);
    const result = await performComment({ postId: 'p1', content: 'Bonjour', author, parentId: 'root-1', deps });

    expect(result).toEqual({ ok: false, message: COMMENT_DAILY_LIMIT_MESSAGE, dailyLimit: { gesture: 'comment', resetAt: RESET_AT } });
    expect(unsentOf(unsentComments.getState(), SCOPE, 'p1')).toHaveLength(0);
  });

  test('un 429 du limiteur GLOBAL reste une panne passagère : le commentaire attend', async () => {
    const { deps } = world([{ ok: false, status: 429, error: 'Rate limit exceeded' }]);
    const result = await performComment({ postId: 'p1', content: 'Bonjour', author, deps });

    expect(result.ok).toBe(true);
    expect(unsentOf(unsentComments.getState(), SCOPE, 'p1')).toHaveLength(1);
  });
});

describe('le rejeu d’un commentaire en attente — 429 DAILY_COMMENT_LIMIT (#9670)', () => {
  test('refusé par la limite du jour au rejeu : il quitte la file et son texte revient au brouillon', async () => {
    const { deps, calls, rows, count } = world(['network', dailyLimit]);
    await performComment({ postId: 'p1', content: 'Bonjour', author, deps });
    expect(unsentOf(unsentComments.getState(), SCOPE, 'p1')).toHaveLength(1);

    expect(await replayUnsentComments(deps, SCOPE, 'p1')).toBe(0);
    expect(unsentOf(unsentComments.getState(), SCOPE, 'p1')).toHaveLength(0);
    expect(rows()).toHaveLength(0);
    expect(count()).toBe(0);
    expect(commentDrafts.get(SCOPE, 'p1').text).toBe('Bonjour');

    await replayUnsentComments(deps, SCOPE, 'p1');
    expect(calls).toHaveLength(2);
  });
});
