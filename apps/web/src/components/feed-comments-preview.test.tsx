import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedPost } from '@/lib/api/feed-pages';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FeedPostCard } from './feed-post-card';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

const comment = (id: string, content: string, extra: Record<string, unknown> = {}) => ({
  id,
  content,
  originalLanguage: 'en',
  createdAt: '2026-09-13T11:56:00.000Z',
  author: { id: `a-${id}`, displayName: `Auteur ${id}`, username: `auteur${id}` },
  ...extra,
});

const post = (partial: Partial<FeedPost>): FeedPost => ({
  id: 'p1',
  type: 'POST',
  createdAt: '2026-09-13T11:55:00.000Z',
  content: 'Bonjour',
  originalLanguage: 'fr',
  author: { id: 'u1', displayName: 'Léa', username: 'lea' },
  commentCount: 12,
  ...partial,
});

const mount = (feedPost: FeedPost, readerLanguages: readonly string[], onComment?: (id: string) => void) => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <FeedPostCard model={resolveFeedCardModel(feedPost, { preferredLanguages: readerLanguages, now: new Date('2026-09-13T12:00:00.000Z') })} {...(onComment === undefined ? {} : { onComment })} />,
    ),
  );
  return container;
};

describe('sous la rangée d’actions, les premiers commentaires, comme iOS', () => {
  test('au plus trois lignes, servies au rang du lecteur, puis « Voir les N commentaires »', () => {
    const opened: string[] = [];
    const comments = [
      comment('c1', 'Hello there', { translations: { es: { text: 'Hola' }, fr: { text: 'Bonjour à toi' } } }),
      comment('c2', 'Second'),
      comment('c3', 'Third'),
      comment('c4', 'Fourth'),
    ];
    const host = mount(post({ comments } as Partial<FeedPost>), ['de', 'fr'], (id) => opened.push(id));
    const lines = [...host.querySelectorAll('[data-feed-comment-preview-line]')];
    expect(lines.length).toBe(3);
    expect(lines[0]?.textContent).toContain('Auteur c1');
    expect(lines[0]?.textContent).toContain('Bonjour à toi');
    expect(lines[0]?.textContent).not.toContain('Hola');
    const more = host.querySelector<HTMLButtonElement>('[data-feed-comments-more]');
    expect(more?.textContent).toContain('12');
    act(() => more?.click());
    expect(opened).toEqual(['p1']);
  });

  test('toucher une ligne visible ouvre les commentaires, une fois, sans ajouter de cible clavier', () => {
    const opened: string[] = [];
    const host = mount(post({ comments: [comment('c1', 'Hi'), comment('c2', 'Yo')] } as Partial<FeedPost>), ['fr'], (id) => opened.push(id));
    const line = host.querySelector<HTMLElement>('[data-feed-comment-preview-line] p');
    act(() => line?.click());
    expect(opened).toEqual(['p1']);
    const list = host.querySelector('[data-feed-comments-preview] ul');
    expect(list?.getAttribute('role')).toBeNull();
    expect(list?.hasAttribute('tabindex')).toBe(false);
    expect(host.querySelectorAll('[data-feed-comments-preview] button').length).toBe(1);
  });

  test('rien quand la liste est vide ou les commentaires fermés', () => {
    expect(mount(post({ comments: [] } as Partial<FeedPost>), ['fr'], () => undefined).querySelector('[data-feed-comments-preview]')).toBeNull();
    act(() => root?.unmount());
    container?.remove();
    expect(mount(post({ comments: [comment('c1', 'Hi')], commentsDisabled: true } as Partial<FeedPost>), ['fr'], () => undefined).querySelector('[data-feed-comments-preview]')).toBeNull();
  });
});
