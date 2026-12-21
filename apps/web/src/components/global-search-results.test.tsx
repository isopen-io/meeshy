import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadGlobalSearchCatalog } from '@/lib/i18n-global-search-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { FeedPost } from '@/lib/api/feed-pages';
import type { MessageSearchRowModel } from '@/lib/view/message-search-row';

import { LoadMore, MessageSearchRow, PostSearchRow, SearchStatus } from './global-search-results';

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
