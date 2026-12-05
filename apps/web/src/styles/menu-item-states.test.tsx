import { readFileSync } from 'node:fs';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { NotificationRow } from '@/components/notification-row';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadNotificationRowCatalog } from '@/lib/i18n-notification-row-catalog';
import type { NotificationRecord } from '@/lib/notifications/record';
import { DiscoverMoreMenu } from '@/routes/discover-more-menu';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;
const CSS = readFileSync(new URL('./ui.css', import.meta.url).pathname, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadNotificationRowCatalog('fr')]);
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const blockOf = (selector: string): string => {
  const start = CSS.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return CSS.slice(start, CSS.indexOf('}', start));
};

const unread: NotificationRecord = {
  id: 'n-1',
  type: 'user_mentioned',
  title: 'Kwame vous a mentionné',
  content: 'Relis la PR',
  actor: { id: 'u-kwame', username: 'kwame', displayName: 'Kwame', avatar: null },
  context: {},
  metadata: {},
  state: { isRead: false, createdAt: '2026-09-13T08:00:00.000Z' },
};

describe('une ligne de menu répond au survol, au foyer et au doigt', () => {
  test('la recette partagée : voile d’encre au survol et au foyer, plus dense à l’appui, contour de marque', () => {
    expect(blockOf('[data-menu-item]:hover')).toContain('color-mix(in srgb, var(--color-ios-ink) 6%, transparent)');
    const focus = blockOf('[data-menu-item]:focus-visible');
    expect(focus).toContain('color-mix(in srgb, var(--color-ios-ink) 6%, transparent)');
    expect(focus).toContain('outline: 2px solid var(--color-ios-brand)');
    expect(focus).toContain('outline-offset: -2px');
    expect(blockOf('[data-menu-item]:active')).toContain('color-mix(in srgb, var(--color-ios-ink) 12%, transparent)');
  });

  test('« Marquer comme lue » et « Supprimer » de la cloche la portent', async () => {
    const host = await mounter.mount(
      <ul>
        <NotificationRow notification={unread} language="fr" now={new Date('2026-09-13T08:05:00.000Z')} onOpen={noop} onMarkRead={noop} onDelete={noop} />
      </ul>,
    );
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Actions de la notification"]')?.click());
    const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')];
    expect(items.length).toBe(2);
    items.forEach((item) => expect(item.hasAttribute('data-menu-item')).toBe(true));
  });

  test('« Personnes bloquées » du ⋯ de la vue Amis la porte', async () => {
    const host = await mounter.mount(<DiscoverMoreMenu language="fr" />);
    await act(async () => host.querySelector<HTMLButtonElement>('button')?.click());
    const item = document.querySelector('[data-friends-more-menu] [role="menuitem"]');
    expect(item?.hasAttribute('data-menu-item')).toBe(true);
  });
});
