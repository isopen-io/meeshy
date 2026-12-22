import { readFileSync } from 'node:fs';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Conversation } from '@/lib/api/types';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { SPLIT_QUERY } from '@/lib/view/split-query';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadHeader } from './thread-header';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let originalMatchMedia: typeof window.matchMedia;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/c/c-groupe' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  originalMatchMedia = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query === SPLIT_QUERY,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  window.matchMedia = originalMatchMedia;
  sessionStore.setState({ session: { status: 'anonymous' } });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  sessionStore.setState({ session: { status: 'anonymous' } });
});

const mount = (node: ReactNode): HTMLDivElement => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<div data-split-detail="">{node}</div>));
  return container;
};

const ACCOUNT = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-moi', username: 'moi', displayName: 'Moi' },
} as unknown as AuthenticatedSession;

const asAccount = () => sessionStore.setState({ session: ACCOUNT });

const CONVERSATION = {
  id: 'c-groupe',
  type: 'group',
  title: 'Équipe Lyon',
  status: 'active',
  visibility: 'private',
  isActive: true,
  memberCount: 12,
  participants: [],
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  unreadCount: 0,
} as unknown as Conversation;

type Props = { readonly composing: boolean; readonly expanded?: boolean; readonly onToggleExpanded?: () => void };

const header = ({ composing, expanded = false, onToggleExpanded = () => {} }: Props) => (
  <ThreadHeader
    title="Équipe Lyon"
    accent="#0ea5e9"
    conversation={CONVERSATION}
    viewerId="u-moi"
    group
    otherUnread={3}
    expanded={expanded}
    onToggleExpanded={onToggleExpanded}
    readingMenuRows={[]}
    onSelectReadingMode={() => {}}
    composing={composing}
  />
);

const rerender = (props: Props) => act(() => root?.render(<div data-split-detail="">{header(props)}</div>));

describe('pendant la saisie, l’en-tête se réduit au retour et à l’avatar, comme iOS', () => {
  test('composeur au focus : ni grappe d’actions, ni identité, ni partage ; le retour garde son compteur et l’avatar reste', () => {
    asAccount();
    const el = mount(header({ composing: true, expanded: true }));
    expect(el.querySelector('.thread-header-actions')).toBeNull();
    expect(el.querySelector('h1')).toBeNull();
    expect(el.querySelector('[data-thread-back]')?.textContent).toContain('3');
    expect(el.querySelector('[data-thread-header-compact-avatar]')).not.toBeNull();
  });

  test('toucher l’avatar pendant la saisie redéplie l’en-tête entier', () => {
    asAccount();
    const el = mount(header({ composing: true }));
    act(() => (el.querySelector('[data-thread-header-compact-avatar]') as HTMLElement).click());
    expect(el.querySelector('.thread-header-actions')).not.toBeNull();
    expect(el.querySelector('h1')).not.toBeNull();
  });

  test('toucher l’avatar compact DÉPLIE l’en-tête quand il était replié, comme iOS — même si le focus quitte le composeur (#21801)', () => {
    asAccount();
    let expanded = false;
    const toggle = () => {
      expanded = !expanded;
    };
    const el = mount(header({ composing: true, expanded, onToggleExpanded: toggle }));
    act(() => (el.querySelector('[data-thread-header-compact-avatar]') as HTMLElement).click());
    expect(expanded).toBe(true);
    rerender({ composing: false, expanded, onToggleExpanded: toggle });
    expect(el.querySelector('[data-thread-expanded]')).not.toBeNull();
  });

  test('déjà déplié, toucher l’avatar compact ne le replie pas', () => {
    asAccount();
    let toggles = 0;
    const el = mount(header({ composing: true, expanded: true, onToggleExpanded: () => (toggles += 1) }));
    act(() => (el.querySelector('[data-thread-header-compact-avatar]') as HTMLElement).click());
    expect(toggles).toBe(0);
    expect(el.querySelector('h1')).not.toBeNull();
  });

  test('le composeur quitté, l’en-tête revient entier', () => {
    asAccount();
    const el = mount(header({ composing: true }));
    rerender({ composing: false });
    expect(el.querySelector('.thread-header-actions')).not.toBeNull();
    expect(el.querySelector('h1')).not.toBeNull();
    expect(el.querySelector('[data-thread-header-compact-avatar]')).toBeNull();
  });

  test('le retour de la grappe d’actions se fait en fondu', () => {
    const css = readFileSync(new URL('../styles/thread-scene.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\[data-thread-header-returning\][^{]*\{[^}]*animation:[^;]*var\(--motion-rise-duration\) var\(--motion-rise\)/);
  });

  test('revenu de la saisie, la grappe porte le marqueur du fondu', () => {
    asAccount();
    const el = mount(header({ composing: true }));
    rerender({ composing: false });
    expect(el.querySelector('.thread-header-actions')?.hasAttribute('data-thread-header-returning')).toBe(true);
  });
});

describe('déplier l’en-tête fait descendre son contenu, comme iOS', () => {
  test('l’identité dépliée porte le marqueur de l’entrée ; repliée, non', () => {
    asAccount();
    const el = mount(header({ composing: false, expanded: true }));
    expect(el.querySelector('[data-thread-expanded]')).not.toBeNull();
    rerender({ composing: false, expanded: false });
    expect(el.querySelector('[data-thread-expanded]')).toBeNull();
  });

  test('l’entrée glisse de 6 px et se révèle sur la courbe de montée ; sous mouvement réduit, un fondu seul', () => {
    const css = readFileSync(new URL('../styles/thread-scene.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\[data-thread-expanded\] \{\s*animation: thread-header-drop var\(--motion-rise-duration\) var\(--motion-rise\) backwards;/);
    expect(css).toMatch(/@keyframes thread-header-drop \{\s*from \{\s*opacity: 0;\s*transform: translateY\(-6px\);/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^}]*\[data-thread-expanded\][^}]*animation-name: thread-chrome-fade;/);
  });
});
