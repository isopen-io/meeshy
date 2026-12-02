import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import type { PollViewerResults } from '@meeshy/shared/types/poll';

import { endToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';

import type { ApiResult, HttpRequest } from './http';
import { applyPollEvent, createPoll, decodePollResults, performPollVote, pollQueryKey, readPoll, withMyChoice } from './polls';

/**
 * LE SONDAGE CÔTÉ WEB (#12639) — les routes de la passerelle (#12638) : lire,
 * voter (optimiste, rendu au refus), créer, et les décomptes que le temps réel
 * pousse (`poll:voted`, `poll:closed`) sans jamais perdre le choix du lecteur.
 */

const results = (overrides: Partial<PollViewerResults> = {}): PollViewerResults => ({
  pollId: 'p-1',
  messageId: 'm-1',
  conversationId: 'c-a',
  question: 'On dîne où ?',
  multipleChoice: false,
  anonymous: false,
  closesAt: null,
  closedAt: null,
  totalVoters: 2,
  options: [
    { id: 'o1', text: 'Ici', votes: 2, voterParticipantIds: ['p-a', 'p-b'] },
    { id: 'o2', text: 'Là', votes: 0, voterParticipantIds: [] },
  ],
  myOptionIds: [],
  ...overrides,
});

function transport(answer: ApiResult<unknown> | (() => Promise<ApiResult<unknown>>)) {
  const requests: HttpRequest[] = [];
  return {
    requests,
    request: async <T,>(request: HttpRequest): Promise<ApiResult<T>> => {
      requests.push(request);
      return (typeof answer === 'function' ? await answer() : answer) as ApiResult<T>;
    },
  };
}

const seeded = (data: PollViewerResults = results()): QueryClient => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(pollQueryKey('c-a', 'm-1'), data);
  return queryClient;
};

const cached = (queryClient: QueryClient) => queryClient.getQueryData<PollViewerResults>(pollQueryKey('c-a', 'm-1'));

afterEach(() => endToEndRegimeLedger.getState().reset());

describe('decodePollResults', () => {
  test('lit la charge de la passerelle, et refuse une forme qui n’en est pas une', () => {
    expect(decodePollResults(results())).toEqual(results());
    expect(decodePollResults({ ...results(), options: [{ id: 'o1' }] })).toBeNull();
    expect(decodePollResults({ pollId: 'p-1' })).toBeNull();
  });

  test('une charge de diffusion n’a pas de choix du lecteur : il est vide, jamais inventé', () => {
    const { myOptionIds: _mine, ...broadcast } = results();
    expect(decodePollResults(broadcast)?.myOptionIds).toEqual([]);
  });
});

describe('readPoll', () => {
  test('GET sur la route du message, résultats vus par ce lecteur', async () => {
    const t = transport({ ok: true, data: results({ myOptionIds: ['o1'] }) });
    expect(await readPoll({ transport: t, conversationId: 'c-a', messageId: 'm-1' })).toEqual(results({ myOptionIds: ['o1'] }));
    expect(t.requests).toEqual([{ method: 'GET', path: '/api/v1/conversations/c-a/messages/m-1/poll' }]);
  });
});

describe('withMyChoice — le décompte que le geste produit, avant la réponse', () => {
  test('un premier vote compte une voix et un votant de plus', () => {
    const next = withMyChoice(results(), ['o2']);
    expect(next.options.map((option) => option.votes)).toEqual([2, 1]);
    expect(next.totalVoters).toBe(3);
    expect(next.myOptionIds).toEqual(['o2']);
  });

  test('changer de choix déplace la voix sans compter un votant de plus', () => {
    const next = withMyChoice(results({ myOptionIds: ['o1'] }), ['o2']);
    expect(next.options.map((option) => option.votes)).toEqual([1, 1]);
    expect(next.totalVoters).toBe(2);
  });

  test('retirer son vote rend la voix et le votant', () => {
    const next = withMyChoice(results({ myOptionIds: ['o1'] }), []);
    expect(next.options.map((option) => option.votes)).toEqual([1, 0]);
    expect(next.totalVoters).toBe(1);
  });
});

describe('performPollVote', () => {
  test('voter part en PUT, se voit tout de suite, et la réponse du serveur fait foi', async () => {
    const queryClient = seeded();
    let release!: (value: ApiResult<unknown>) => void;
    const t = transport(() => new Promise((resolve) => (release = resolve)));
    const pending = performPollVote({ queryClient, transport: t, conversationId: 'c-a', messageId: 'm-1', optionIds: ['o2'] });
    await new Promise((r) => setTimeout(r, 0));
    expect(cached(queryClient)?.myOptionIds).toEqual(['o2']);
    expect(cached(queryClient)?.options[1]?.votes).toBe(1);
    release({ ok: true, data: results({ totalVoters: 5, myOptionIds: ['o2'] }) });
    expect(await pending).toBe('done');
    expect(t.requests).toEqual([{ method: 'PUT', path: '/api/v1/conversations/c-a/messages/m-1/poll/vote', body: { optionIds: ['o2'] } }]);
    expect(cached(queryClient)?.totalVoters).toBe(5);
  });

  test('un choix vide RETIRE le vote (DELETE)', async () => {
    const queryClient = seeded(results({ myOptionIds: ['o1'] }));
    const t = transport({ ok: true, data: results({ totalVoters: 1 }) });
    expect(await performPollVote({ queryClient, transport: t, conversationId: 'c-a', messageId: 'm-1', optionIds: [] })).toBe('done');
    expect(t.requests[0]?.method).toBe('DELETE');
  });

  test('un refus REND le décompte d’avant', async () => {
    const queryClient = seeded();
    const t = transport({ ok: false, status: 500, error: 'boom' });
    expect(await performPollVote({ queryClient, transport: t, conversationId: 'c-a', messageId: 'm-1', optionIds: ['o2'] })).toBe('failed');
    expect(cached(queryClient)).toEqual(results());
  });

  test('un sondage clos entre-temps se dit « clos », et le décompte revient', async () => {
    const queryClient = seeded();
    const t = transport({ ok: false, status: 409, error: 'POLL_CLOSED', code: 'POLL_CLOSED' });
    expect(await performPollVote({ queryClient, transport: t, conversationId: 'c-a', messageId: 'm-1', optionIds: ['o2'] })).toBe('closed');
    expect(cached(queryClient)).toEqual(results());
  });

  test('une coupure se dit « hors ligne »', async () => {
    const queryClient = seeded();
    const t = transport(() => Promise.reject(new Error('net')));
    expect(await performPollVote({ queryClient, transport: t, conversationId: 'c-a', messageId: 'm-1', optionIds: ['o2'] })).toBe('offline');
    expect(cached(queryClient)).toEqual(results());
  });

  test('un décompte poussé pendant le vol n’est pas écrasé par le retour arrière', async () => {
    const queryClient = seeded();
    let release!: (value: ApiResult<unknown>) => void;
    const t = transport(() => new Promise((resolve) => (release = resolve)));
    const pending = performPollVote({ queryClient, transport: t, conversationId: 'c-a', messageId: 'm-1', optionIds: ['o2'] });
    await new Promise((r) => setTimeout(r, 0));
    const { myOptionIds: _mine, ...pushed } = results({ totalVoters: 9 });
    applyPollEvent(queryClient, pushed);
    release({ ok: false, status: 500, error: 'boom' });
    await pending;
    expect(cached(queryClient)?.totalVoters).toBe(9);
  });

  test('un refus après un décompte poussé pendant le vol rend AUSSI le choix d’avant : le lecteur ne voit pas coché un vote que le serveur n’a pas pris', async () => {
    const queryClient = seeded(results({ myOptionIds: ['o1'] }));
    let release!: (value: ApiResult<unknown>) => void;
    const t = transport(() => new Promise((resolve) => (release = resolve)));
    const pending = performPollVote({ queryClient, transport: t, conversationId: 'c-a', messageId: 'm-1', optionIds: ['o2'] });
    await new Promise((r) => setTimeout(r, 0));
    const { myOptionIds: _mine, ...pushed } = results({ totalVoters: 9 });
    applyPollEvent(queryClient, pushed);
    release({ ok: false, status: 500, error: 'boom' });
    expect(await pending).toBe('failed');
    expect(cached(queryClient)?.totalVoters).toBe(9);
    expect(cached(queryClient)?.myOptionIds).toEqual(['o1']);
  });

  test('un refus ne défait pas un geste PLUS RÉCENT du lecteur', async () => {
    const queryClient = seeded();
    const releases: ((value: ApiResult<unknown>) => void)[] = [];
    const t = transport(() => new Promise((resolve) => releases.push(resolve)));
    const first = performPollVote({ queryClient, transport: t, conversationId: 'c-a', messageId: 'm-1', optionIds: ['o2'] });
    await new Promise((r) => setTimeout(r, 0));
    const second = performPollVote({ queryClient, transport: t, conversationId: 'c-a', messageId: 'm-1', optionIds: ['o1'] });
    await new Promise((r) => setTimeout(r, 0));
    releases[0]?.({ ok: false, status: 500, error: 'boom' });
    await first;
    expect(cached(queryClient)?.myOptionIds).toEqual(['o1']);
    releases[1]?.({ ok: true, data: results({ myOptionIds: ['o1'], totalVoters: 3 }) });
    await second;
  });
});

describe('applyPollEvent — poll:voted / poll:closed', () => {
  test('les décomptes poussés remplacent ceux du cache, le choix du lecteur reste le sien', () => {
    const queryClient = seeded(results({ myOptionIds: ['o1'] }));
    const { myOptionIds: _mine, ...pushed } = results({ totalVoters: 4, closedAt: '2026-11-30T10:00:00.000Z' });
    applyPollEvent(queryClient, pushed);
    expect(cached(queryClient)?.totalVoters).toBe(4);
    expect(cached(queryClient)?.closedAt).toBe('2026-11-30T10:00:00.000Z');
    expect(cached(queryClient)?.myOptionIds).toEqual(['o1']);
  });

  test('un sondage que ce lecteur n’a pas en cache n’est pas inventé', () => {
    const queryClient = new QueryClient();
    applyPollEvent(queryClient, results());
    expect(cached(queryClient)).toBeUndefined();
  });

  test('une charge illisible ne touche à rien', () => {
    const queryClient = seeded();
    applyPollEvent(queryClient, { messageId: 'm-1' });
    expect(cached(queryClient)).toEqual(results());
  });
});

describe('createPoll', () => {
  const request = { question: 'On dîne où ?', options: ['Ici', 'Là'], multipleChoice: false, anonymous: false, clientMessageId: 'cid_1' };

  test('POST sur la route des sondages ; le sondage rendu entre en cache', async () => {
    const queryClient = new QueryClient();
    const t = transport({ ok: true, data: { message: { id: 'm-1' }, poll: results() } });
    expect(await createPoll({ queryClient, transport: t, conversationId: 'c-a', request })).toBe('sent');
    expect(t.requests).toEqual([{ method: 'POST', path: '/api/v1/conversations/c-a/polls', body: request }]);
    expect(cached(queryClient)).toEqual(results());
  });

  test('une conversation vue chiffrée de bout en bout ne voit rien partir', async () => {
    endToEndRegimeLedger.setState({ sealed: { 'c-a': true } });
    const t = transport({ ok: true, data: null });
    expect(await createPoll({ queryClient: new QueryClient(), transport: t, conversationId: 'c-a', request })).toBe('refused');
    expect(t.requests).toEqual([]);
  });

  test('un refus de la passerelle se dit, rien n’entre en cache', async () => {
    const queryClient = new QueryClient();
    const t = transport({ ok: false, status: 409, error: 'x', code: 'POLL_E2EE_UNSUPPORTED' });
    expect(await createPoll({ queryClient, transport: t, conversationId: 'c-a', request })).toBe('refused');
    expect(cached(queryClient)).toBeUndefined();
  });
});
