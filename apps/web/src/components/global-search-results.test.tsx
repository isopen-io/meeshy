import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadGlobalSearchCatalog } from '@/lib/i18n-global-search-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { FeedPost } from '@/lib/api/feed-pages';
import type { MessageSearchRowModel } from '@/lib/view/message-search-row';

import { CommunitySearchStatus, LoadMore, MessageSearchRow, PostSearchRow, SearchStatus } from './global-search-results';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadGlobalSearchCatalog('fr');
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const pressable = (button: HTMLButtonElement | null) => {
  expect(button?.className).toContain('btn-press');
  expect(button?.className).toContain('focus-visible:outline-2');
  expect(button?.style.outlineColor).toBe('var(--color-ios-brand)');
};

describe('les boutons de la recherche générale répondent au toucher et au clavier, comme la cloche', () => {
  test('« Réessayer » se presse et montre son focus', async () => {
    const host = await mounter.mount(<SearchStatus language="fr" state="error" isEmpty emptyKey="people.empty" onRetry={noop} />);
    pressable(host.querySelector<HTMLButtonElement>('[data-search-state="error"] button'));
  });

  test('« Charger plus » se presse et montre son focus', async () => {
    const host = await mounter.mount(<LoadMore language="fr" busy={false} onMore={noop} />);
    pressable(host.querySelector<HTMLButtonElement>('[data-search-more]'));
  });
});

const NOW = new Date('2026-09-13T12:00:00.000Z');

const post = (overrides: Partial<FeedPost> = {}): FeedPost => ({
  id: 'p-1',
  type: 'POST',
  createdAt: '2026-09-13T09:00:00.000Z',
  content: 'Un bel Été à la plage',
  author: { id: 'u-ada', username: 'ada', displayName: 'Ada Lovelace', avatar: null },
  media: [{ id: 'm-1', mimeType: 'image/jpeg', fileUrl: 'https://cdn.example/p.jpg' }],
  ...overrides,
});

const message = (overrides: Partial<MessageSearchRowModel> = {}): MessageSearchRowModel => ({
  messageId: 'm-1',
  conversationId: 'c-1',
  author: 'Ada',
  sentAt: '2026-09-13T09:00:00.000Z',
  dateLabel: '09:00',
  excerpt: 'Rendez-vous cet Été à la plage',
  translated: false,
  veiled: false,
  veilLength: 0,
  mediaGlyph: null,
  conversationName: 'Les amis',
  accent: '#6366f1',
  ...overrides,
});

describe('la rangée d’un post trouvé se lit comme sur iOS', () => {
  test('l’avatar de l’auteur en tête, la date courte à côté du nom, le type sur sa ligne, la vignette en 52', async () => {
    const host = await mounter.mount(
      <ul>
        <PostSearchRow post={post()} language="fr" preferredLanguages={['fr']} query="" now={NOW} />
      </ul>,
    );
    const link = host.querySelector('[data-search-post] a');
    expect(link?.firstElementChild?.querySelector('[data-avatar-initials]')?.textContent).toBe('AL');
    expect(link?.querySelector('[data-search-post-author]')?.textContent).toBe('Ada Lovelace');
    expect(link?.querySelector('time')?.getAttribute('dateTime')).toBe('2026-09-13T09:00:00.000Z');
    expect(link?.querySelector('time')?.textContent).not.toBe('');
    const kind = link?.querySelector('[data-search-post-kind]');
    expect(kind?.textContent).toBe('Post');
    expect(kind?.querySelector('svg')).not.toBeNull();
    expect(link?.querySelector('img[src*="p.jpg"]')?.className).toContain('size-[52px]');
  });

  test('un réel et une story disent leur type', async () => {
    const host = await mounter.mount(
      <ul>
        <PostSearchRow post={post({ id: 'r', type: 'REEL' })} language="fr" preferredLanguages={['fr']} query="" now={NOW} />
        <PostSearchRow post={post({ id: 's', type: 'STORY' })} language="fr" preferredLanguages={['fr']} query="" now={NOW} />
      </ul>,
    );
    expect(host.querySelector('[data-search-post="r"] [data-search-post-kind]')?.textContent).toBe('Réel');
    expect(host.querySelector('[data-search-post="s"] [data-search-post-kind]')?.textContent).toBe('Story');
  });
});

describe('la rangée d’un message traduit se lit comme sur iOS (#25825)', () => {
  test('la traduction se signale par l’icône seule ; le mot « Traduit » ne s’entend qu’au lecteur d’écran', async () => {
    const host = await mounter.mount(
      <ul>
        <MessageSearchRow model={message({ translated: true })} language="fr" query="" />
      </ul>,
    );
    const mark = host.querySelector('[data-search-translated]');
    expect(mark?.querySelector('svg')).not.toBeNull();
    expect(mark?.querySelector('.sr-only')?.textContent).toBe('Traduit');
    expect([...(mark?.childNodes ?? [])].filter((node) => node.nodeType === 3 && (node.textContent ?? '').trim() !== '')).toEqual([]);
  });

  test('un message servi dans sa langue d’origine ne porte aucune marque', async () => {
    const host = await mounter.mount(
      <ul>
        <MessageSearchRow model={message()} language="fr" query="" />
      </ul>,
    );
    expect(host.querySelector('[data-search-translated]')).toBeNull();
  });
});

describe('le terme cherché est signalé dans l’extrait, comme sur iOS', () => {
  test('message : « éte » surligne « Été », sans tenir compte des accents ni de la casse', async () => {
    const host = await mounter.mount(
      <ul>
        <MessageSearchRow model={message()} language="fr" query="éte" />
      </ul>,
    );
    expect(host.querySelector('[data-search-message] mark')?.textContent).toBe('Été');
  });

  test('post : le terme est surligné dans le texte servi', async () => {
    const host = await mounter.mount(
      <ul>
        <PostSearchRow post={post()} language="fr" preferredLanguages={['fr']} query="plage" now={NOW} />
      </ul>,
    );
    expect(host.querySelector('[data-search-post] mark')?.textContent).toBe('plage');
  });

  test('un extrait voilé ne porte aucune marque', async () => {
    const host = await mounter.mount(
      <ul>
        <MessageSearchRow model={message({ veiled: true, veilLength: 12, excerpt: '' })} language="fr" query="plage" />
      </ul>,
    );
    expect(host.querySelector('[data-search-veiled]')).not.toBeNull();
    expect(host.querySelector('mark')).toBeNull();
  });
});

describe('toucher un résultat se voit avant la navigation', () => {
  test('les rangées de messages et de posts s’enfoncent sous le doigt', async () => {
    const host = await mounter.mount(
      <ul>
        <MessageSearchRow model={message()} language="fr" query="" />
        <PostSearchRow post={post()} language="fr" preferredLanguages={['fr']} query="" now={NOW} />
      </ul>,
    );
    host.querySelectorAll('a').forEach((link) => expect(link.className).toContain('btn-press'));
    expect(host.querySelectorAll('a').length).toBe(2);
  });
});

describe('#25788 — une panne de l’onglet Communautés passe par le bloc d’état du kit', () => {
  test('rien à montrer et la passerelle en panne : le bloc dit l’échec et « Réessayer » relance', async () => {
    let retried = 0;
    const host = await mounter.mount(<CommunitySearchStatus language="fr" state="error" isEmpty onRetry={() => (retried += 1)} />);
    const block = host.querySelector('[data-search-state="error"] [data-kit-state-block]');
    expect(block?.getAttribute('data-kind')).toBe('error');
    expect(block?.textContent).toContain('La recherche n’a pas abouti');
    await mounter.click(block?.querySelector<HTMLButtonElement>('button') ?? null);
    expect(retried).toBe(1);
  });

  test('hors ligne, le bloc le dit', async () => {
    const host = await mounter.mount(<CommunitySearchStatus language="fr" state="offline" isEmpty onRetry={noop} />);
    expect(host.querySelector('[data-search-state="offline"] [data-kit-state-block]')?.getAttribute('data-kind')).toBe('offline');
  });

  test('mes communautés restent affichées : la panne se dit en bandeau, sans les effacer', async () => {
    const host = await mounter.mount(<CommunitySearchStatus language="fr" state="error" isEmpty={false} onRetry={noop} />);
    const strip = host.querySelector('[data-search-state="error"]');
    expect(strip?.getAttribute('role')).toBe('alert');
    expect(strip?.querySelector('[data-kit-state-block]')).toBeNull();
  });
});
