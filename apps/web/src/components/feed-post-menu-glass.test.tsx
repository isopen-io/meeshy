import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ModelPostMenu, type PostMenuHost } from './feed-post-menu';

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

const model = resolveFeedCardModel(
  { id: 'p1', type: 'POST', createdAt: '2026-09-13T11:55:00.000Z', content: 'Bonjour', originalLanguage: 'fr', author: { id: 'u-other', displayName: 'Nour', username: 'nour' } },
  { preferredLanguages: ['fr'], now: new Date('2026-09-13T12:00:00.000Z') },
);

const MENU: PostMenuHost = {
  viewerId: 'u-me',
  onCopyText: () => undefined,
  onPin: () => undefined,
  onEdit: () => Promise.resolve('done'),
  onDelete: () => undefined,
  onReport: () => undefined,
};

const disc = (tone: 'card' | 'overlay') => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<ModelPostMenu model={model} isDetail={false} tone={tone} menu={MENU} onShare={() => {}} />));
  return container.querySelector<HTMLElement>('[data-feed-post-menu] > span');
};

describe('le ⋯ posé sur un média', () => {
  test('prend le verre profond du kit, rond, sans voile peint à la main', () => {
    const span = disc('overlay');
    expect(span?.getAttribute('data-glass-tone')).toBe('deep');
    expect(span?.className).not.toContain('glass-call');
    expect(span?.className).toContain('rounded-full');
    expect(span?.style.backgroundColor).toBe('');
  });

  test('sur le fond de la carte, il reste nu', () => {
    const span = disc('card');
    expect(span?.hasAttribute('data-glass-tone')).toBe(false);
  });
});
