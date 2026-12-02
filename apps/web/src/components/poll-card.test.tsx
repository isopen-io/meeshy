import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PollViewerResults } from '@meeshy/shared/types/poll';

import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { applyPollEvent, pollQueryKey } from '@/lib/api/polls';
import { loadPollCatalog, translatePoll } from '@/lib/i18n-poll-catalog';
import { openPollResults, pollResultsStore } from '@/lib/polls/poll-results-store';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PollCard } from './poll-card';

/**
 * LA BULLE D'UN SONDAGE (#12639) — ses options se lisent avec leurs parts, un
 * toucher vote (optimiste, rendu au refus), le temps réel fait bouger les
 * décomptes, et « Voir les résultats » ouvre la feuille en direct.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await loadPollCatalog('fr');
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let root: Root | undefined;

afterEach(() => {
  if (root !== undefined) act(() => root?.unmount());
  root = undefined;
  pollResultsStore.getState().close();
  document.body.replaceChildren();
});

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

const noWatch: WatchRealtime = () => () => undefined;

function mount(options: { readonly data?: PollViewerResults; readonly reply?: (request: HttpRequest) => Promise<ApiResult<unknown>>; readonly question?: { readonly text: string; readonly language?: string } } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (options.data !== undefined) queryClient.setQueryData(pollQueryKey('c-a', 'm-1'), options.data);
  const requests: HttpRequest[] = [];
  const reply = options.reply ?? (async () => ({ ok: true, data: results() }));
  const transport = {
    request: async <T,>(request: HttpRequest): Promise<ApiResult<T>> => {
      requests.push(request);
      return (await reply(request)) as ApiResult<T>;
    },
  };
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <QueryClientProvider client={queryClient}>
        <PollCard conversationId="c-a" messageId="m-1" language="fr" transport={transport} watch={noWatch} {...(options.question === undefined ? {} : { question: options.question })} />
      </QueryClientProvider>,
    );
  });
  return { container, queryClient, requests };
}

const optionButton = (container: HTMLElement, id: string) => container.querySelector<HTMLButtonElement>(`[data-poll-option="${id}"]`);

describe('PollCard', () => {
  test('les options se lisent avec leur part et le nombre de votants', () => {
    const { container } = mount({ data: results() });
    expect(optionButton(container, 'o1')?.getAttribute('aria-label')).toBe(translatePoll('fr', 'poll.option.summary', { option: 'Ici', percent: '100', count: '2' }));
    expect(container.textContent).toContain(translatePoll('fr', 'poll.card.voters', { count: '2' }));
  });

  test('cache vide : le chargement se dit, puis les options arrivent du serveur', async () => {
    const { container, requests } = mount({});
    expect(container.textContent).toContain(translatePoll('fr', 'poll.card.loading'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /api/v1/conversations/c-a/messages/m-1/poll']);
    expect(optionButton(container, 'o2')).not.toBeNull();
  });

  test('un toucher vote tout de suite (aria-pressed), et part en PUT', async () => {
    let release!: (value: ApiResult<unknown>) => void;
    const { container, requests } = mount({ data: results(), reply: () => new Promise((resolve) => (release = resolve)) });
    await act(async () => {
      optionButton(container, 'o2')?.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(optionButton(container, 'o2')?.getAttribute('aria-pressed')).toBe('true');
    expect(requests.at(-1)).toEqual({ method: 'PUT', path: '/api/v1/conversations/c-a/messages/m-1/poll/vote', body: { optionIds: ['o2'] } });
    await act(async () => {
      release({ ok: true, data: results({ myOptionIds: ['o2'], totalVoters: 3, options: [{ id: 'o1', text: 'Ici', votes: 2 }, { id: 'o2', text: 'Là', votes: 1 }] }) });
    });
    expect(optionButton(container, 'o2')?.getAttribute('aria-pressed')).toBe('true');
  });

  test('un refus rend le choix d’avant et se dit', async () => {
    const { container } = mount({ data: results(), reply: async () => ({ ok: false, status: 500, error: 'boom' }) });
    await act(async () => {
      optionButton(container, 'o2')?.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(optionButton(container, 'o2')?.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('[role="status"]')?.textContent).toBe(translatePoll('fr', 'poll.vote.failed'));
  });

  test('un sondage clos ne s’offre plus au vote : ses options ne sont plus des boutons', () => {
    const { container } = mount({ data: results({ closedAt: '2026-11-30T10:00:00.000Z' }) });
    expect(optionButton(container, 'o1')?.tagName).not.toBe('BUTTON');
    expect(container.textContent).toContain(translatePoll('fr', 'poll.card.closed'));
  });

  test('« Voir les résultats » ouvre la feuille, et les décomptes poussés y arrivent en direct', async () => {
    const { container, queryClient } = mount({ data: results() });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-poll-view-results]')?.click();
    });
    const sheet = document.querySelector('[role="dialog"][data-poll-results]');
    expect(sheet?.textContent).toContain(translatePoll('fr', 'poll.results.title'));
    const { myOptionIds: _mine, ...pushed } = results({ totalVoters: 7 });
    await act(async () => applyPollEvent(queryClient, pushed));
    expect(document.querySelector('[data-poll-results]')?.textContent).toContain(translatePoll('fr', 'poll.card.voters', { count: '7' }));
  });

  test('le menu d’appui long ouvre la feuille de CE sondage, pas d’un autre', async () => {
    mount({ data: results() });
    await act(async () => openPollResults({ conversationId: 'c-a', messageId: 'm-other' }));
    expect(document.querySelector('[data-poll-results]')).toBeNull();
    await act(async () => openPollResults({ conversationId: 'c-a', messageId: 'm-1' }));
    expect(document.querySelector('[data-poll-results]')).not.toBeNull();
  });

  test('la feuille pose la question SERVIE par le Prisme, celle que la bulle montre — jamais l’original', async () => {
    mount({ data: results(), question: { text: 'Where shall we eat?', language: 'en' } });
    await act(async () => openPollResults({ conversationId: 'c-a', messageId: 'm-1' }));
    const asked = document.querySelector('[data-poll-results] [data-poll-results-question]');
    expect(asked?.textContent).toBe('Where shall we eat?');
    expect(asked?.getAttribute('lang')).toBe('en');
    expect(document.querySelector('[data-poll-results]')?.textContent).not.toContain('On dîne où ?');
  });

  test('Échap ferme la feuille', async () => {
    mount({ data: results() });
    await act(async () => openPollResults({ conversationId: 'c-a', messageId: 'm-1' }));
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.querySelector('[data-poll-results]')).toBeNull();
    expect(pollResultsStore.getState().target).toBeNull();
  });
});
