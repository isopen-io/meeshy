import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { resetFixtureNotificationsForTests } from '@/lib/api/fixtures-notifications';
import { notificationListKey, type NotificationsInfiniteData } from '@/lib/api/notifications';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadNotificationRowCatalog } from '@/lib/i18n-notification-row-catalog';
import type { NotificationRecord } from '@/lib/notifications/record';
import { createRouter, navigate } from '@/lib/router';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { stubOnline } from '../test-support/navigator-online';
import type { RendreGlobal } from '../test-support/global-patch';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

let rendreOnline: RendreGlobal | undefined;
let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadNotificationRowCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  if (root !== undefined) {
    const mounted = root;
    act(() => {
      mounted.unmount();
    });
  }
  container?.remove();
  root = undefined;
  container = undefined;
  appQueryClient.removeQueries({ queryKey: ['notifications'] });
  resetFixtureNotificationsForTests();
  rendreOnline?.();
  rendreOnline = undefined;
});

const joined = (id: string): NotificationRecord => ({
  id,
  type: 'contact_joined',
  title: 'Awa est sur Meeshy !',
  content: 'Dites-lui bonjour',
  actor: { id: 'u-awa', username: 'awa', displayName: 'Awa', avatar: null },
  context: {},
  metadata: {},
  state: { isRead: false, createdAt: new Date().toISOString() },
});

const seed = (notifications: readonly NotificationRecord[]) =>
  appQueryClient.setQueryData<NotificationsInfiniteData>(notificationListKey('all'), {
    pages: [{ notifications, hasMore: false, nextCursor: null }],
    pageParams: [undefined],
  });

async function attendre(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 150 && !condition(); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

async function ouvrir(): Promise<HTMLDivElement> {
  const { Router } = createRouter({ notifications: { pattern: '/notifications', screen: () => import('./notifications') } }, () => <p>absent</p>);
  navigate('/notifications', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  container = host;
  const mounted = createRoot(host);
  root = mounted;
  await act(async () => {
    mounted.render(<Router wrap={(children) => children} skeleton={null} />);
  });
  await attendre(() => host.querySelector('[data-notification-id], [data-read]') !== null);
  return host;
}

const announce = (host: ParentNode) => host.querySelector('[data-notifications-announce]');

describe('l’issue d’un geste de la cloche se VOIT', () => {
  test('un geste rapide hors ligne affiche une pastille d’erreur lisible, pas une région sr-only', async () => {
    seed([joined('fx-notif-message')]);
    rendreOnline = stubOnline(false);
    const host = await ouvrir();
    const write = host.querySelector('[data-quick-action="write"]') as HTMLButtonElement;
    await act(async () => {
      write.click();
    });
    await attendre(() => (announce(host)?.textContent ?? '') !== '');
    const region = announce(host);
    expect(region?.textContent).toContain('Hors ligne');
    expect(region?.getAttribute('data-announce-tone')).toBe('error');
    expect(region?.className).not.toContain('sr-only');
  });

  test('une suppression refusée par la passerelle le dit à l’écran', async () => {
    seed([joined('fx-ghost-2')]);
    const host = await ouvrir();
    const deleteItem = () => document.querySelector('[data-notification-action="delete"]') as HTMLButtonElement | null;
    const menu = host.querySelector('[aria-label="Actions de la notification"]') as HTMLButtonElement;
    await act(async () => {
      menu.click();
    });
    await attendre(() => deleteItem() !== null);
    await act(async () => {
      deleteItem()?.click();
    });
    await attendre(() => (announce(host)?.textContent ?? '') !== '');
    expect(announce(host)?.getAttribute('data-announce-tone')).toBe('error');
  });
});

describe('un geste rapide commence par marquer la notification lue, comme iOS', () => {
  test('« Écrire » rend la rangée lue au geste', async () => {
    seed([joined('fx-notif-mention')]);
    rendreOnline = stubOnline(false);
    const host = await ouvrir();
    expect(host.querySelector('[data-read]')?.getAttribute('data-read')).toBe('false');
    await act(async () => {
      (host.querySelector('[data-quick-action="write"]') as HTMLButtonElement).click();
    });
    await attendre(() => host.querySelector('[data-read]')?.getAttribute('data-read') === 'true');
    expect(host.querySelector('[data-read]')?.getAttribute('data-read')).toBe('true');
  });
});

describe('une notification supprimée se replie et rend le focus à la suivante, comme la liste iOS', () => {
  test('les rangées sont suivies par le FLIP de la liste, et « Supprimer » du menu passe le focus à la rangée suivante', async () => {
    seed([joined('fx-notif-message'), joined('fx-notif-mention')]);
    const host = await ouvrir();
    const rows = () => [...host.querySelectorAll<HTMLElement>('li[data-notification]')];
    expect(rows().map((row) => row.getAttribute('data-row'))).toEqual(['fx-notif-message', 'fx-notif-mention']);
    const menu = rows()[0]?.querySelector<HTMLButtonElement>('[aria-label="Actions de la notification"]');
    await act(async () => menu?.click());
    await attendre(() => document.querySelector('[data-notification-action="delete"]') !== null);
    await act(async () => (document.querySelector('[data-notification-action="delete"]') as HTMLButtonElement).click());
    const ended = Object.defineProperty(new Event('transitionend', { bubbles: true }), 'propertyName', { value: 'transform' });
    await act(async () => rows()[0]?.querySelector('[data-notification-swipe-content]')?.dispatchEvent(ended));
    await attendre(() => rows().every((row) => row.getAttribute('data-notification') !== 'fx-notif-message' || row.hasAttribute('data-row-exiting')));
    const next = host.querySelector('li[data-notification="fx-notif-mention"]');
    expect(next?.contains(document.activeElement)).toBe(true);
  });
});

describe('la dernière notification d’une catégorie se replie avant l’état vide', () => {
  test('supprimer l’unique notification : la rangée sort, et l’état vide n’arrive qu’après', async () => {
    const proto = HTMLElement.prototype;
    const ownAnimate = Object.getOwnPropertyDescriptor(proto, 'animate');
    const realMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes('no-preference'), media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    proto.animate = function () {
      return { finished: new Promise<void>(() => {}), cancel: () => {} } as unknown as Animation;
    } as typeof proto.animate;
    try {
      seed([joined('fx-notif-message')]);
      const host = await ouvrir();
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Actions de la notification"]')?.click());
      await attendre(() => document.querySelector('[data-notification-action="delete"]') !== null);
      await act(async () => (document.querySelector('[data-notification-action="delete"]') as HTMLButtonElement).click());
      const ended = Object.defineProperty(new Event('transitionend', { bubbles: true }), 'propertyName', { value: 'transform' });
      await act(async () => host.querySelector('[data-notification-swipe-content]')?.dispatchEvent(ended));
      await attendre(() => host.querySelector('li[data-notification="fx-notif-message"]')?.hasAttribute('data-row-exiting') === true || host.querySelector('[data-notifications-empty]') !== null);
      expect(host.querySelector('li[data-notification="fx-notif-message"]')?.hasAttribute('data-row-exiting')).toBe(true);
      expect(host.querySelector('[data-notifications-empty]')).toBeNull();
    } finally {
      window.matchMedia = realMatchMedia;
      if (ownAnimate === undefined) Reflect.deleteProperty(proto, 'animate');
      else Object.defineProperty(proto, 'animate', ownAnimate);
    }
  });
});
