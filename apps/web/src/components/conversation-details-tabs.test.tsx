import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from '@/lib/api/conversations';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { sessionStore } from '@/lib/api/session';
import type { Conversation, Participant } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadConversationManageCatalog } from '@/lib/i18n-conversation-manage-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateSessionStore } from '@/test-support/session-isolation';

import { ConversationDetailsSheet } from './conversation-details-sheet';

/**
 * **LA FICHE D'UNE CONVERSATION DÉFILE D'UN BLOC ET ÉPINGLE SES ONGLETS** (#17909, miroir de #17907 sur iOS) —
 * l'en-tête, les boutons, la sécurité et les épinglés s'en vont avec le contenu ; la barre d'onglets reste, une
 * barre compacte dit de quelle conversation il s'agit. La position réelle se mesure dans un navigateur
 * (`scripts/lib/check-details-pin.mjs`) : ici, c'est la structure qui la rend possible.
 */

isolateSessionStore();

const participant = (id: string, name: string, role = 'member'): Participant =>
  ({
    id: `p-${id}`,
    conversationId: 'c-groupe',
    userId: `u-${id}`,
    type: 'user',
    displayName: name,
    role,
    language: 'fr',
    isActive: true,
    isOnline: false,
    joinedAt: new Date('2026-01-01'),
    user: { id: `u-${id}`, username: id, displayName: name },
  }) as Participant;

const conversation = (overrides: Partial<Conversation> = {}): Conversation =>
  ({
    id: 'c-groupe',
    type: 'group',
    title: 'Équipe Lyon',
    status: 'active',
    visibility: 'private',
    isActive: true,
    memberCount: 2,
    currentUserRole: 'admin',
    participants: [participant('moi', 'Moi Même', 'admin'), participant('nour', 'Nour Haddad')],
    createdAt: new Date('2026-01-15'),
    updatedAt: new Date('2026-01-15'),
    unreadCount: 0,
    ...overrides,
  }) as Conversation;

const depsOf = (): ConversationsDeps => {
  const request = async (_req: HttpRequest): Promise<ApiResult<unknown>> => new Promise(() => {});
  return { source: 'gateway', transport: Object.assign(request, { request }) as unknown as HttpTransport };
};

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadConversationManageCatalog('fr')]);
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

const signIn = () =>
  act(() => sessionStore.getState().establish({ user: { id: 'u-moi', username: 'moi', displayName: 'Moi Même' }, token: 't', sessionToken: 's', expiresIn: 3600 }));

const mount = async (c: Conversation = conversation(), focus?: 'invite' | 'members', mayLeave = true) => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ConversationDetailsSheet
          conversation={c}
          title={c.title ?? ''}
          accent="#6366f1"
          viewerId="u-moi"
          deps={depsOf()}
          origin="https://meeshy.me"
          onClose={() => {}}
          {...(mayLeave ? { onRequestDeparture: () => {} } : {})}
          {...(focus === undefined ? {} : { focus })}
        />
      </QueryClientProvider>,
    );
  });
  await settle();
};

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const tabs = () => [...document.querySelectorAll<HTMLElement>('[data-details-tab]')];
const selected = () => $('[data-details-tab][aria-selected="true"]')?.dataset.detailsTab;
const open = async (tab: string) => {
  act(() => $(`[data-details-tab="${tab}"]`)?.click());
  await settle();
};
const scroller = (): HTMLElement => {
  const element = $('[data-conversation-details]');
  if (element === null) throw new Error('la fiche n’a pas de zone de défilement');
  return element;
};
const SCROLLS = /(?:^|\s)overflow(?:-y)?-(?:auto|scroll)(?:\s|$)/;
const scrollers = () => [...(scroller().closest('dialog')?.querySelectorAll<HTMLElement>('*') ?? [])].filter((node) => SCROLLS.test(node.className.toString()));

describe('les onglets de la fiche (#17909)', () => {
  test('quatre onglets, chacun son icône et son mot ; « Membres » s’ouvre d’abord', async () => {
    signIn();
    await mount();

    expect(tabs().map((tab) => [tab.dataset.detailsTab, tab.textContent])).toEqual([
      ['members', 'Membres'],
      ['media', 'Médias'],
      ['stats', 'Stats'],
      ['options', 'Options'],
    ]);
    for (const tab of tabs()) expect(tab.querySelector('svg')?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(selected()).toBe('members');
  });

  test('un seul panneau est monté, nommé par son onglet', async () => {
    signIn();
    await mount();
    expect($('[data-conversation-details-members-section]')).not.toBeNull();
    expect($('[data-conversation-details-media]')).toBeNull();

    await open('media');

    expect(selected()).toBe('media');
    expect($('[data-conversation-details-members-section]')).toBeNull();
    expect($('[role="tabpanel"]')?.contains($('[data-conversation-details-media]'))).toBe(true);
    expect($('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe($('[data-details-tab="media"]')?.id ?? 'absent');
    expect($('[data-details-tab="media"]')?.getAttribute('aria-controls')).toBe($('[role="tabpanel"]')?.id ?? 'absent');
  });

  test('« Options » porte ce que le lecteur règle pour lui, et les départs', async () => {
    signIn();
    await mount();
    expect($('[data-conversation-departure="delete"]')).toBeNull();

    await open('options');

    expect($('[role="tabpanel"]')?.contains($('[data-conversation-options]'))).toBe(true);
    expect($('[role="tabpanel"]')?.contains($('[data-conversation-departure="delete"]'))).toBe(true);
  });

  test('les flèches parcourent les onglets', async () => {
    signIn();
    await mount();
    act(() => $('[data-details-tab="members"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    expect(selected()).toBe('media');
  });

  test('ouverte pour « Inviter », elle n’ouvre l’ajout qu’une fois, pas au retour sur l’onglet', async () => {
    signIn();
    await mount(conversation(), 'invite');
    for (let turn = 0; turn < 100 && $('[data-add-members]') === null; turn += 1) await settle();
    expect($('[data-add-members]')).not.toBeNull();

    await open('media');
    await open('members');

    expect($('[data-add-members]')).toBeNull();
  });
});

describe('un seul défilement (#17909)', () => {
  test('la barre d’onglets s’épingle en haut de la zone qui défile, sans rien entre les deux', async () => {
    signIn();
    await mount();
    const bar = $('[data-details-tabs]');

    expect(bar?.parentElement).toBe(scroller());
    expect(bar?.classList.contains('sticky')).toBe(true);
    expect(bar?.classList.contains('top-0')).toBe(true);
  });

  test('aucun onglet n’apporte son propre défilement', async () => {
    signIn();
    await mount();
    for (const tab of ['members', 'media', 'stats', 'options']) {
      await open(tab);
      expect([tab, ...scrollers().map((node) => node.hasAttribute('data-conversation-details'))]).toEqual([tab, true]);
    }
  });

  test('l’en-tête et les boutons défilent avec le reste, avant les onglets', async () => {
    signIn();
    await mount();
    const bar = $('[data-details-tabs]');
    for (const selector of ['[data-conversation-details-banner]', '[data-conversation-details-name]', '[data-conversation-details-share]', '[data-conversation-departure="leave"]']) {
      const element = $(selector);
      expect([selector, scroller().contains(element)]).toEqual([selector, true]);
      expect([selector, Boolean(element!.compareDocumentPosition(bar!) & Node.DOCUMENT_POSITION_FOLLOWING)]).toEqual([selector, true]);
    }
  });
});

describe('la barre compacte et les commandes (#17909)', () => {
  test('elle paraît quand l’en-tête est passé, et s’efface au retour en haut', async () => {
    await mount();
    const bar = $('[data-details-compact]');
    expect($('[data-details-compact-name]')?.textContent).toBe('Équipe Lyon');
    expect($('[data-details-compact-type]')?.textContent).toBe('Groupe');
    expect(bar?.hasAttribute('data-shown')).toBe(false);

    act(() => {
      scroller().scrollTop = 400;
      scroller().dispatchEvent(new Event('scroll'));
    });
    expect(bar?.hasAttribute('data-shown')).toBe(true);

    act(() => {
      scroller().scrollTop = 0;
      scroller().dispatchEvent(new Event('scroll'));
    });
    expect(bar?.hasAttribute('data-shown')).toBe(false);
  });

  test('Fermer et Réglages restent hors de la zone qui défile', async () => {
    signIn();
    await mount();
    for (const selector of ['[data-sheet-close]', '[data-conversation-details-settings]', '[data-details-compact]']) {
      expect([selector, $(selector) !== null, scroller().contains($(selector))]).toEqual([selector, true, false]);
    }
  });

  test('« Réglages » ouvre les réglages du groupe, par-dessus la fiche', async () => {
    signIn();
    await mount();
    expect($('[data-conversation-settings]')).toBeNull();

    act(() => $('[data-conversation-details-settings]')?.click());
    for (let turn = 0; turn < 100 && $('[data-conversation-settings]') === null; turn += 1) await settle();

    expect($('[data-conversation-settings]')).not.toBeNull();
    expect($('[data-conversation-settings]')?.closest('[data-conversation-details]')).toBeNull();
  });

  test('un simple membre et un tête-à-tête n’ont pas de « Réglages »', async () => {
    signIn();
    await mount(conversation({ currentUserRole: 'member' }));
    expect($('[data-conversation-details-settings]')).toBeNull();
    act(() => root.unmount());
    container.remove();

    await mount(conversation({ type: 'direct', title: 'Nour Haddad' }));
    expect($('[data-conversation-details-settings]')).toBeNull();
  });

  test('un visiteur sans compte n’a que « Membres » et « Médias »', async () => {
    act(() => sessionStore.setState({ session: { status: 'anonymous' } }));
    await mount(conversation({ currentUserRole: 'member' }), undefined, false);
    expect(tabs().map((tab) => tab.dataset.detailsTab)).toEqual(['members', 'media']);
  });
});
