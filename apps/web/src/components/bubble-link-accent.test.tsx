import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { renderToStaticMarkup } from 'react-dom/server';

import { Bubble } from './bubble';
import { FocalRow } from './focal-row';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  host = null;
  root = null;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const messageWith = (id: string, reactionSummary: Record<string, number>, senderId = 'u-amina', content = 'Bonjour') =>
  ({
    id,
    conversationId: 'c-reactions',
    senderId,
    content,
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 0,
    readCount: 0,
    reactionCount: Object.values(reactionSummary).reduce((sum, n) => sum + n, 0),
    reactionSummary,
    isEncrypted: false,
    createdAt: new Date('2026-09-08T09:00:00.000Z'),
    translations: [],
    sender: { displayName: 'Amina Diallo', type: 'user' },
  }) as unknown as Message;

const render = (message: Message, onReact: (glyph: string) => void = () => {}) => {
  if (host === null) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  }
  act(() =>
    root?.render(
      <Bubble
        place={{ message, head: true, tail: true, opensDay: null }}
        languages={['fr']}
        isGrouped
        viewerId="u-viewer"
        ephemeralDeadline={{ state: 'none' }}
        onJumpToMessage={() => {}}
        onPickLanguage={() => {}}
        onReact={onReact}
      />,
    ),
  );
  return host as HTMLDivElement;
};

const linkOf = (message: Message) => render(message).querySelector<HTMLAnchorElement>('a[href^="https://"]');

describe('le lien d’une bulle suit l’accent de la conversation', () => {
  test('dans une bulle reçue, le lien est peint à l’accent de la conversation', () => {
    const link = linkOf(messageWith('m1', {}, 'u-amina', 'Regarde https://meeshy.me/a'));
    expect(link?.style.color).toBe('var(--accent, var(--color-ios-brand))');
  });

  test('dans une bulle envoyée, le lien garde l’encre posée sur l’accent', () => {
    const link = linkOf(messageWith('m2', {}, 'u-viewer', 'Regarde https://meeshy.me/b'));
    expect(link?.style.color).toBe('var(--color-ios-on-brand)');
  });
});

describe('la rangée plate du mode Focal peint aussi ses liens à l’accent', () => {
  test('un lien de la rangée plate porte l’accent de la conversation', () => {
    const html = renderToStaticMarkup(
      <FocalRow
        mode="focal"
        place={{ message: messageWith('m3', {}, 'u-amina', 'Regarde https://meeshy.me/c'), head: true, tail: true, opensDay: null }}
        languages={['fr']}
        viewerId="u-viewer"
        ephemeralDeadline={{ state: 'none' }}
        onJumpToMessage={() => {}}
        onPickLanguage={() => {}}
      />,
    );
    expect(html).toMatch(/<a[^>]*href="https:\/\/meeshy\.me\/c"[^>]*style="color:var\(--accent, var\(--color-ios-brand\)\)"/);
  });
});
