import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';

import { apiDeps } from '@/lib/api/deps';
import type { HttpTransport } from '@/lib/api/http';
import { postQueryKey } from '@/lib/api/publication-detail';
import { appQueryClient } from '@/lib/api/query-client';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { navigate } from '@/lib/router';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Router } from './route-table';

/**
 * **UNE STORY S'OUVRE DE N'IMPORTE OÙ DANS LE MOTEUR PRINCIPAL, AVEC SES
 * J'AIME ET LE MIEN (#22630).** Retour porteur : « quand j'ouvre une story
 * reçue, je n'ai pas le nombre de j'aime de la story et mes j'aime ne sont
 * pas reconnus ». Chaque porte (carte reçue en conversation, notification,
 * lien, rail, profil) mène à `/story/<id>` ; ces témoins montent cette route
 * contre une passerelle simulée et lisent le rail du lecteur.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const STORY_ID = '674b1f0e9c3a2d0012ab3401';

const ACCOUNT = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-moi', username: 'moi', displayName: 'Moi' },
} as unknown as AuthenticatedSession;

const hoursFrom = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString();

/** La story telle que `GET /posts/:id` et `?scope=stories` la servent : sept j'aime, dont le mien. */
const servedStory = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  id: STORY_ID,
  type: 'STORY',
  createdAt: hoursFrom(-1),
  expiresAt: hoursFrom(20),
  visibility: 'PUBLIC',
  content: 'Le marché de Dakar, ce matin.',
  originalLanguage: 'fr',
  author: { id: 'u-amani', username: 'amani', displayName: 'Amani Diallo' },
  media: [],
  viewCount: 3,
  isViewedByMe: false,
  commentCount: 0,
  reactionCount: 7,
  likeCount: 7,
  currentUserReactions: ['❤️'],
  isLikedByMe: true,
  ...overrides,
});

type Gateway = {
  readonly stories: () => Promise<unknown>;
  readonly post: () => Promise<unknown>;
};

const NEVER = (): Promise<unknown> => new Promise(() => undefined);

const deps = apiDeps as unknown as { source: string; transport: HttpTransport };
const saved = { source: deps.source, transport: deps.transport };

const useGateway = (gateway: Gateway): void => {
  const fake = (async () => ({ ok: true, data: [] })) as unknown as HttpTransport;
  fake.request = (async (request: { readonly method: string; readonly path: string }) => {
    if (request.method === 'GET' && request.path.includes('scope=stories')) return { ok: true, status: 200, data: await gateway.stories() };
    if (request.method === 'GET' && request.path === postsEndpoints.byPostId(STORY_ID)) return { ok: true, status: 200, data: await gateway.post() };
    return { ok: true, status: 200, data: request.method === 'GET' ? [] : {} };
  }) as unknown as HttpTransport['request'];
  deps.source = 'gateway';
  deps.transport = fake;
};

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/feed' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  appQueryClient.clear();
  deps.source = saved.source;
  deps.transport = saved.transport;
  sessionStore.setState({ session: { status: 'anonymous' } });
  navigate('/feed', true);
});

const tick = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

async function waitFor(container: HTMLDivElement, selector: string): Promise<Element> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = container.querySelector(selector);
    if (found !== null) return found;
    await tick();
  }
  throw new Error(`élément jamais monté : ${selector}`);
}

/** `card` : la carte que la conversation a déjà peinte — posée APRÈS la session, dont l'ouverture vide le cache. */
async function openAt(path: string, card?: Readonly<Record<string, unknown>>): Promise<HTMLDivElement> {
  sessionStore.setState({ session: ACCOUNT });
  if (card !== undefined) appQueryClient.setQueryData(postQueryKey(String(card['id'])), card);
  navigate(path, true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <Router wrap={(children) => children} skeleton={null} />
      </QueryClientProvider>,
    );
  });
  return container;
}

const openStory = (card?: Readonly<Record<string, unknown>>) => openAt(`/story/${STORY_ID}`, card);

const heartOf = async (host: HTMLDivElement) => {
  const heart = await waitFor(host, '[data-story-action="react"]');
  return { pressed: heart.getAttribute('aria-pressed'), count: heart.querySelector('[data-viewer-count]')?.textContent ?? null };
};

describe('/story/<id> ouvert depuis une carte, une notification ou un lien', () => {
  test('une story hors du corpus du plateau arrive par `GET /posts/:id` avec ses sept j’aime et le mien', async () => {
    useGateway({ stories: async () => [], post: async () => servedStory() });
    const host = await openStory();
    expect(await heartOf(host)).toEqual({ pressed: 'true', count: '7' });
  });

  test('une story du corpus du plateau garde ses sept j’aime et le mien', async () => {
    useGateway({ stories: async () => [servedStory()], post: NEVER });
    const host = await openStory();
    expect(await heartOf(host)).toEqual({ pressed: 'true', count: '7' });
  });

  test('reçue en conversation, la story se peint TOUT DE SUITE depuis la carte, j’aime compris, sans attendre le réseau', async () => {
    useGateway({ stories: NEVER, post: NEVER });
    const host = await openStory(servedStory());
    await waitFor(host, '[data-story-scene]');
    expect(host.querySelector('[data-kit-progress-ring]')).toBeNull();
    expect(await heartOf(host)).toEqual({ pressed: 'true', count: '7' });
  });

  test('la carte aimée là-bas (`isLikedByMe`, `likeCount`) fait foi sur une liste de réactions périmée', async () => {
    useGateway({ stories: NEVER, post: NEVER });
    const host = await openStory(servedStory({ likeCount: 8, isLikedByMe: true, reactionCount: 7, currentUserReactions: [] }));
    expect(await heartOf(host)).toEqual({ pressed: 'true', count: '8' });
  });
});

/** Le nombre de diapositives que la barre de progression annonce pour l'auteur ouvert. */
const progressOf = (host: HTMLDivElement, index: number, total: number): Element | null =>
  host.querySelector(
    `[role="group"][aria-label="${translate(currentInterfaceLanguage(), 'story.viewer.position', { index: String(index), total: String(total) })}"]`,
  );

describe('/story/<id> ouvert depuis sa carte, puis le corpus arrive (#22635)', () => {
  test('les autres stories de l’auteur se proposent dès que le corpus arrive, sans quitter celle qu’on regarde', async () => {
    const corpus: { release: (stories: unknown) => void } = { release: () => undefined };
    const SECOND_ID = '674b1f0e9c3a2d0012ab3402';
    useGateway({
      stories: () =>
        new Promise((resolve) => {
          corpus.release = resolve;
        }),
      post: NEVER,
    });
    const host = await openStory(servedStory());
    await waitFor(host, '[data-story-scene]');
    expect(progressOf(host, 1, 1)).not.toBeNull();

    await act(async () => {
      corpus.release([servedStory(), servedStory({ id: SECOND_ID, createdAt: hoursFrom(-0.5), content: 'Le port, à midi.' })]);
    });
    for (let attempt = 0; attempt < 60 && progressOf(host, 1, 2) === null; attempt += 1) await tick();

    expect(progressOf(host, 1, 2)).not.toBeNull();
    expect(await heartOf(host)).toEqual({ pressed: 'true', count: '7' });
  });
});

describe('/reel/<id> ouvert depuis une carte', () => {
  const REEL_ID = '674b1f0e9c3a2d0012ab3409';
  const servedReel = {
    id: REEL_ID,
    type: 'REEL',
    createdAt: hoursFrom(-2),
    visibility: 'PUBLIC',
    content: 'Le pont, au coucher.',
    originalLanguage: 'fr',
    author: { id: 'u-amani', username: 'amani', displayName: 'Amani Diallo' },
    media: [],
    viewCount: 40,
    likeCount: 12,
    isLikedByMe: true,
    commentCount: 0,
    bookmarkCount: 0,
    isBookmarkedByMe: false,
  };

  test('le lecteur de réels s’ouvre sur la carte déjà en main, ses douze j’aime et le mien', async () => {
    useGateway({ stories: NEVER, post: NEVER });
    const host = await openAt(`/reel/${REEL_ID}`, servedReel);
    const like = await waitFor(host, '[data-reel-gesture="like"]');
    expect(like.getAttribute('aria-pressed')).toBe('true');
    expect(like.querySelector('[data-viewer-count]')?.textContent).toBe('12');
  });
});
