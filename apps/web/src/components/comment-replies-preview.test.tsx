import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { apiDeps } from '@/lib/api/deps';
import { createHttpTransport, type HttpTransport } from '@/lib/api/http';
import { postQueryKey } from '@/lib/api/publication-detail';
import { appQueryClient } from '@/lib/api/query-client';
import { loadCommentRepliesAction } from '@/lib/api/query';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import {
  BARE_ROOT,
  LONG_ROOT,
  SERVED_COMMENTS_PAGE,
  SERVED_POST,
  SERVED_REPLIES_PAGE,
  SHORT_ROOT,
  withoutReplyPreviews,
} from '@/test-support/served-comments-page';

import { CommentThread } from './comment-thread';

/**
 * **CE QUE LE LECTEUR VOIT D'UN FIL REPLIÉ** (#26655, comme iOS et Android) — les deux premières réponses, arrivées avec
 * la page, et « Voir plus de réponses » seulement s'il en reste. Une passerelle d'avant n'envoie pas d'aperçu : le fil
 * garde son « Voir les réponses (n) », et ne se lit qu'au geste.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const deps = apiDeps as { source: typeof apiDeps.source; transport: HttpTransport };
const real = { ...apiDeps };
const THREAD = SERVED_REPLIES_PAGE.data.map(({ id }) => id);

const gateway: { page: unknown; readonly asked: string[]; refuses: boolean } = { page: SERVED_COMMENTS_PAGE, asked: [], refuses: false };

const reply = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const answer = async (input: RequestInfo | URL): Promise<Response> => {
  const url = new URL(String(input));
  if (!url.pathname.includes(`/${SERVED_POST}/comments`)) return reply(404, { success: false, error: 'non prévu' });
  if (!url.pathname.endsWith('/replies')) return reply(200, gateway.page);
  gateway.asked.push(url.pathname.split('/').at(-2) ?? '');
  return gateway.refuses ? reply(403, { success: false, error: 'refus' }) : reply(200, SERVED_REPLIES_PAGE);
};

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  deps.source = 'gateway';
  deps.transport = createHttpTransport({ base: 'https://gate.test', fetchImpl: answer as typeof fetch, timeoutMs: 0 });
  /* Un refus se montre tout de suite : les reprises de l'application ne sont pas le sujet. */
  appQueryClient.setQueryDefaults(postQueryKey(SERVED_POST), { retry: false });
  await loadInterfaceCatalog('fr');
});

afterEach(async () => {
  await mounter.unmountAll();
  appQueryClient.removeQueries({ queryKey: postQueryKey(SERVED_POST) });
  gateway.page = SERVED_COMMENTS_PAGE;
  gateway.asked.splice(0);
  gateway.refuses = false;
});

afterAll(async () => {
  Object.assign(deps, real);
  appQueryClient.setQueryDefaults(postQueryKey(SERVED_POST), {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const settle = (ms = 20) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

const open = async (): Promise<HTMLElement> => {
  const container = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <CommentThread postId={SERVED_POST} />
    </QueryClientProvider>,
  );
  for (let turn = 0; turn < 100 && container.querySelector('[data-comment-row]') === null; turn += 1) await settle(5);
  await settle();
  return container;
};

const under = (container: HTMLElement, rootId: string) => container.querySelector<HTMLElement>(`[data-comment-replies="${rootId}"]`);
const rows = (container: HTMLElement, rootId: string) =>
  [...(under(container, rootId)?.querySelectorAll('[data-comment-row]') ?? [])].map((row) => row.getAttribute('data-comment-row'));
const toggle = (container: HTMLElement, rootId: string) =>
  under(container, rootId)?.querySelector<HTMLButtonElement>('[data-comment-replies-toggle]') ?? null;
const press = async (button: HTMLButtonElement | null) => {
  await act(async () => button?.click());
  await settle();
};

describe('un fil replié montre ses premières réponses', () => {
  test('elles sont là sans aucune lecture, avec « Voir plus de réponses » là où il en reste', async () => {
    const container = await open();
    expect(rows(container, LONG_ROOT)).toEqual(THREAD.slice(0, 2));
    expect(toggle(container, LONG_ROOT)?.textContent).toBe('Voir plus de réponses');
    expect(toggle(container, LONG_ROOT)?.getAttribute('aria-expanded')).toBe('false');
    expect(rows(container, SHORT_ROOT)).toEqual(['0000000000000000000000dd']);
    expect(toggle(container, SHORT_ROOT)).toBeNull();
    expect(under(container, BARE_ROOT)).toBeNull();
    expect(gateway.asked).toEqual([]);
  });

  test('le geste lit la suite, et masquer rend les deux premières', async () => {
    const container = await open();
    const [first] = under(container, LONG_ROOT)?.querySelectorAll('[data-comment-row]') ?? [];
    await press(toggle(container, LONG_ROOT));
    expect(gateway.asked).toEqual([LONG_ROOT]);
    expect(rows(container, LONG_ROOT)).toEqual(THREAD);
    expect(under(container, LONG_ROOT)?.querySelector('[data-comment-row]')).toBe(first ?? null);

    const button = toggle(container, LONG_ROOT);
    expect(button?.textContent).toBe('Masquer les réponses');
    expect(container.querySelector(`[id="${button?.getAttribute('aria-controls') ?? ''}"]`)?.textContent).toContain('texte 204');
    await press(button);
    await settle(260);
    expect(rows(container, LONG_ROOT)).toEqual(THREAD.slice(0, 2));
  });

  test('une lecture refusée laisse les deux premières et propose de réessayer', async () => {
    const container = await open();
    gateway.refuses = true;
    await press(toggle(container, LONG_ROOT));
    expect(rows(container, LONG_ROOT)).toEqual(THREAD.slice(0, 2));
    const retry = under(container, LONG_ROOT)?.querySelector<HTMLButtonElement>('[data-comment-replies-retry]') ?? null;
    expect(retry).not.toBeNull();
    gateway.refuses = false;
    await press(retry);
    expect(rows(container, LONG_ROOT)).toEqual(THREAD);
  });

  test('« Imager avec les réponses » prend le fil entier, pas son aperçu ; refusé, il garde l’aperçu', async () => {
    await open();
    const joined = async () => {
      const read = { ids: [] as readonly string[] };
      await act(async () => {
        read.ids = (await loadCommentRepliesAction(SERVED_POST, LONG_ROOT)).map(({ id }) => id);
      });
      return read.ids;
    };
    gateway.refuses = true;
    expect(await joined()).toEqual(THREAD.slice(0, 2));
    gateway.refuses = false;
    expect(await joined()).toEqual(THREAD);
    expect(await joined()).toEqual(THREAD);
    expect(gateway.asked).toEqual([LONG_ROOT, LONG_ROOT]);
  });
});

describe('une passerelle d’avant : le fil se lit au geste', () => {
  test('replié, il annonce son compte et ne montre ni ne lit rien ; déplié, il se lit', async () => {
    gateway.page = withoutReplyPreviews<object>(SERVED_COMMENTS_PAGE);
    const container = await open();
    expect(rows(container, LONG_ROOT)).toEqual([]);
    expect(toggle(container, LONG_ROOT)?.textContent).toBe('Voir les réponses (4)');
    expect(toggle(container, SHORT_ROOT)?.textContent).toBe('Voir les réponses (1)');
    expect(gateway.asked).toEqual([]);

    await press(toggle(container, LONG_ROOT));
    expect(gateway.asked).toEqual([LONG_ROOT]);
    expect(rows(container, LONG_ROOT)).toEqual(THREAD);
    await press(toggle(container, LONG_ROOT));
    await settle(260);
    expect(rows(container, LONG_ROOT)).toEqual([]);
  });
});
