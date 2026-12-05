import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { NotificationRow } from '@/components/notification-row';
import { loadNotificationRowCatalog } from '@/lib/i18n-notification-row-catalog';
import type { NotificationRecord } from '@/lib/notifications/record';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { NotificationCategoryRail, NotificationsError, NotificationsHeader, NotificationsSkeleton } from './notifications';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadNotificationRowCatalog('fr');
});

afterEach(() => {
  mounter.unmountAll();
  installHapticsDriver(null);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const recordCues = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

describe('le rail des catégories confirme la bascule', () => {
  test('la puce qu’on allume rebondit et le geste se sent', async () => {
    const cues = recordCues();
    const host = await mounter.mount(<NotificationCategoryRail language="fr" selected="all" onSelect={noop} />);
    const messages = host.querySelector<HTMLButtonElement>('[data-category="messages"]');
    expect(messages?.hasAttribute('data-popped')).toBe(false);
    await act(async () => messages?.click());
    expect(host.querySelector('[data-category="messages"]')?.hasAttribute('data-popped')).toBe(true);
    expect(cues).toContain('light');
  });

  test('« Plus » fait monter les puces révélées en décalé', async () => {
    const host = await mounter.mount(<NotificationCategoryRail language="fr" selected="all" onSelect={noop} />);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-category-more]')?.click());
    const revealed = [...host.querySelectorAll<HTMLElement>('[data-category]')].filter((el) => !['all', 'unread', 'messages'].includes(el.getAttribute('data-category') ?? ''));
    expect(revealed.length).toBeGreaterThan(0);
    revealed.forEach((pill, rank) => {
      expect(pill.classList.contains('chip-rise')).toBe(true);
      expect(pill.style.getPropertyValue('--list-chip-rank')).toBe(String(rank));
    });
    expect(host.querySelector('[data-category="all"]')?.classList.contains('chip-rise')).toBe(false);
  });
});

describe('« Tout lire » répond au doigt', () => {
  test('état d’appui et retour haptique léger', async () => {
    const cues = recordCues();
    let marked = 0;
    const host = await mounter.mount(<NotificationsHeader language="fr" unread={2} onMarkAllRead={() => (marked += 1)} />);
    const button = host.querySelector<HTMLButtonElement>('[data-mark-all-read]');
    expect(button?.classList.contains('btn-press')).toBe(true);
    await act(async () => button?.click());
    expect(marked).toBe(1);
    expect(cues).toContain('light');
  });
});

const invite = (): NotificationRecord => ({
  id: 'n-awa',
  type: 'contact_joined',
  title: 'Awa est sur Meeshy !',
  content: '',
  actor: { id: 'u-awa', username: 'awa', displayName: 'Awa', avatar: null },
  context: {},
  metadata: {},
  state: { isRead: false, createdAt: '2026-09-13T08:00:00.000Z' },
});

const quickRow = (connectRequested: boolean) => (
  <ul>
    <NotificationRow
      notification={invite()}
      language="fr"
      now={new Date('2026-09-13T08:05:00.000Z')}
      onOpen={noop}
      onMarkRead={noop}
      onDelete={noop}
      onQuickAction={noop}
      isFriend={false}
      connectRequested={connectRequested}
    />
  </ul>
);

describe('les gestes rapides d’une rangée', () => {
  test('ce sont des boutons du kit, en capsule : « Se connecter » en primaire, « Écrire » teinté', () => {
    const html = renderToStaticMarkup(quickRow(false));
    const buttons = html.match(/<button[^>]*data-quick-action="[a-z]+"[^>]*>/g) ?? [];
    expect(buttons.length).toBe(2);
    for (const button of buttons) {
      expect(button).toContain('data-kit-button');
      expect(button).toContain('data-shape="capsule"');
    }
    expect(html.match(/<button[^>]*data-quick-action="connect"[^>]*>/)?.[0]).toContain('data-kind="primary"');
    expect(html.match(/<button[^>]*data-quick-action="write"[^>]*>/)?.[0]).toContain('data-kind="tinted"');
    expect(html).not.toContain('animate-spin');
  });

  test('« Se connecter » qui passe à « Demande envoyée » rebondit', async () => {
    const host = await mounter.mount(quickRow(false));
    expect(host.querySelector('[data-quick-action="connect"] .kit-toggle-pop')).toBeNull();
    await mounter.rerender(host, quickRow(true));
    expect(host.querySelector('[data-quick-action="connect"] .kit-toggle-pop')).not.toBeNull();
  });

  test('« Rappeler » a un état d’appui', () => {
    const html = renderToStaticMarkup(
      <ul>
        <NotificationRow
          notification={{ ...invite(), type: 'missed_call', context: { conversationId: 'c1', conversationType: 'direct' }, metadata: { callType: 'audio' } }}
          language="fr"
          now={new Date('2026-09-13T08:05:00.000Z')}
          onOpen={noop}
          onMarkRead={noop}
          onDelete={noop}
        />
      </ul>,
    );
    expect(html.match(/<button[^>]*data-notification-call-back[^>]*>/)?.[0]).toContain('btn-press');
  });
});

describe('les états de la cloche viennent du kit', () => {
  test('l’erreur à cache vide est le bloc d’état du kit, et son « Réessayer » montre qu’il travaille', () => {
    const html = renderToStaticMarkup(<NotificationsError language="fr" online onRetry={noop} retrying />);
    expect(html).toContain('data-kit-state-block');
    expect(html).toContain('data-notifications-retry');
    expect(html).toContain('aria-busy="true"');
  });

  test('le squelette est fait des squelettes du kit', () => {
    const html = renderToStaticMarkup(<NotificationsSkeleton />);
    expect(html).toContain('data-kit-skeleton');
    expect(html).not.toContain('background-color:var(--color-edge)');
  });
});

describe('« Écrire » d’une notification montre que le tap est pris', () => {
  test('pendant l’ouverture de la conversation, la puce est occupée et son glyphe devient une attente', () => {
    const idle = renderToStaticMarkup(quickRow(false));
    expect(idle.match(/<button[^>]*data-quick-action="write"[^>]*>/)?.[0]).not.toContain('aria-busy');
    const busy = renderToStaticMarkup(
      <ul>
        <NotificationRow
          notification={invite()}
          language="fr"
          now={new Date('2026-09-13T08:05:00.000Z')}
          onOpen={noop}
          onMarkRead={noop}
          onDelete={noop}
          onQuickAction={noop}
          isFriend={false}
          connectRequested={false}
          writing
        />
      </ul>,
    );
    expect(busy.match(/<button[^>]*data-quick-action="write"[^>]*>/)?.[0]).toContain('aria-busy="true"');
    expect(busy).toContain('data-kit-button-busy');
    expect(busy).not.toContain('animate-spin');
  });
});
