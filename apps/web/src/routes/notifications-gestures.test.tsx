import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { NotificationRow } from '@/components/notification-row';
import { loadNotificationRowCatalog } from '@/lib/i18n-notification-row-catalog';
import type { NotificationRecord } from '@/lib/notifications/record';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { NotificationCategoryRail, NotificationsEmpty, NotificationsError, NotificationsHeader, NotificationsSkeleton } from './notifications';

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

  test('« Plus » se sent et rebondit à chaque appui', async () => {
    const cues = recordCues();
    const host = await mounter.mount(<NotificationCategoryRail language="fr" selected="all" onSelect={noop} />);
    const more = () => host.querySelector<HTMLButtonElement>('[data-category-more]');
    expect(more()?.querySelector('[data-popped]')).toBeNull();
    await act(async () => more()?.click());
    const first = more()?.querySelector('[data-popped]');
    expect(first).not.toBeNull();
    await act(async () => more()?.click());
    const second = more()?.querySelector('[data-popped]');
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(cues).toEqual(['light', 'light']);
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

describe('une cloche vide a sa sortie (#25786)', () => {
  test('« Tout voir » depuis un filtre vide sort du vide', async () => {
    const exits: string[] = [];
    const host = await mounter.mount(<NotificationsEmpty language="fr" category="calls" onExit={() => exits.push('exit')} />);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-notifications-empty-exit="showAll"]')?.click());
    expect(exits).toEqual(['exit']);
  });

  test('« Actualiser » depuis « Toutes » vide relance la liste', async () => {
    const exits: string[] = [];
    const host = await mounter.mount(<NotificationsEmpty language="fr" category="all" onExit={() => exits.push('exit')} />);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-notifications-empty-exit="refresh"]')?.click());
    expect(exits).toEqual(['exit']);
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

describe('« Tout lire » s’efface sans claquer (#18330)', () => {
  test('à zéro, il fond sur place, inerte, puis quitte l’en-tête', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const header = (unread: number) => act(async () => root.render(<NotificationsHeader language="fr" unread={unread} onMarkAllRead={noop} />));
    try {
      await header(2);
      const button = host.querySelector<HTMLButtonElement>('[data-mark-all-read]');
      const ends: (() => void)[] = [];
      if (button !== null) button.animate = (() => ({ finished: new Promise<void>((done) => ends.push(done)), cancel: noop })) as unknown as typeof button.animate;
      await header(0);
      expect(host.querySelector('[data-mark-all-read]')).toBe(button);
      expect(button?.hasAttribute('inert')).toBe(true);
      await act(async () => ends.forEach((done) => done()));
      expect(host.querySelector('[data-mark-all-read]')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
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

const deletableRow = (onDelete: (id: string) => void) => (
  <ul>
    <NotificationRow
      notification={invite()}
      language="fr"
      now={new Date('2026-09-13T08:05:00.000Z')}
      onOpen={noop}
      onMarkRead={noop}
      onDelete={onDelete}
      onQuickAction={noop}
      isFriend={false}
      connectRequested={false}
    />
  </ul>
);

const touch = (type: string, x: number, y: number) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 7, pointerType: 'touch', isPrimary: true });

describe('la rangée de la cloche bouge d’un seul bloc', () => {
  test('la pastille de non-lu se pose au coin de FIN de l’avatar, en RTL comme en LTR', () => {
    const html = renderToStaticMarkup(quickRow(false));
    expect(html).toContain('inset-inline-end:-1px');
    expect(html).not.toMatch(/right:-1px/);
  });

  test('les gestes rapides glissent avec la rangée : ils vivent dans son contenu glissant, hors de son lien', async () => {
    const host = await mounter.mount(quickRow(false));
    expect(host.querySelector('[data-notification-swipe-content] [data-notification-quick-actions]')).not.toBeNull();
    expect(host.querySelector('a [data-quick-action], button [data-quick-action]')).toBeNull();
  });

  test('un appui sur une puce ne démarre pas le glissé de la rangée', async () => {
    const host = await mounter.mount(quickRow(false));
    const chip = host.querySelector('[data-quick-action="write"]');
    const swipe = host.querySelector('[data-notification-swipe]');
    await act(async () => chip?.dispatchEvent(touch('pointerdown', 200, 20)));
    await act(async () => chip?.dispatchEvent(touch('pointermove', 120, 22)));
    expect(swipe?.hasAttribute('data-notification-swipe-active')).toBe(false);
  });

  test('« Supprimer » du menu part comme le glissé : hors champ en fondu, puis supprime une fois', async () => {
    const deleted: string[] = [];
    const host = await mounter.mount(deletableRow((id) => deleted.push(id)));
    await mounter.click(host.querySelector<HTMLButtonElement>('[aria-label="Actions de la notification"]'));
    const menu = document.querySelector('[role="menu"]');
    expect(menu?.hasAttribute('data-layer-motion')).toBe(true);
    await mounter.click(document.querySelector<HTMLButtonElement>('[data-notification-action="delete"]'));
    expect(host.querySelector('[data-notification-swipe-leaving]')).not.toBeNull();
    expect(deleted).toEqual([]);
    const ended = Object.defineProperty(new Event('transitionend', { bubbles: true }), 'propertyName', { value: 'transform' });
    await act(async () => host.querySelector('[data-notification-swipe-content]')?.dispatchEvent(ended));
    expect(deleted).toEqual(['n-awa']);
  });

  test('fermé, le menu joue sa sortie avant de quitter le DOM', async () => {
    const host = await mounter.mount(deletableRow(noop));
    const trigger = host.querySelector<HTMLButtonElement>('[aria-label="Actions de la notification"]');
    await mounter.click(trigger);
    await mounter.click(trigger);
    expect(document.querySelector('[role="menu"]')?.hasAttribute('data-leaving')).toBe(true);
  });
});

describe('glisser une notification non lue découvre « Lu », comme la cloche iOS', () => {
  const rowOf = (isRead: boolean, onMarkRead: (id: string) => void) => (
    <ul>
      <NotificationRow
        notification={{ ...invite(), state: { ...invite().state, isRead } }}
        language="fr"
        now={new Date('2026-09-13T08:05:00.000Z')}
        onOpen={noop}
        onMarkRead={onMarkRead}
        onDelete={noop}
      />
    </ul>
  );
  const swipe = async (host: ParentNode) => {
    const surface = host.querySelector('[data-notification-swipe]');
    await act(async () => surface?.dispatchEvent(touch('pointerdown', 300, 20)));
    await act(async () => surface?.dispatchEvent(touch('pointermove', 270, 20)));
    await act(async () => surface?.dispatchEvent(touch('pointermove', 200, 20)));
    await act(async () => surface?.dispatchEvent(touch('pointerup', 200, 20)));
  };

  test('non lue : « Marquer comme lue » paraît à côté de la corbeille et marque la notification', async () => {
    const read: string[] = [];
    const host = await mounter.mount(rowOf(false, (id) => read.push(id)));
    await swipe(host);
    const markRead = host.querySelector<HTMLButtonElement>('[data-notification-swipe-actions] button[aria-label="Marquer comme lue"]');
    expect(markRead).not.toBeNull();
    await act(async () => markRead?.click());
    expect(read).toEqual(['n-awa']);
  });

  test('lue : aucune action « Lu » n’est découverte', async () => {
    const host = await mounter.mount(rowOf(true, noop));
    await swipe(host);
    expect(host.querySelector('[data-notification-swipe-actions]')).toBeNull();
  });
});

describe('une ligne sans destination (#18330)', () => {
  const row = (type: string, isRead: boolean) => (
    <ul>
      <NotificationRow
        notification={{ ...invite(), type, actor: null, state: { isRead, createdAt: '2026-09-13T08:00:00.000Z' } }}
        language="fr"
        now={new Date('2026-09-13T08:05:00.000Z')}
        onOpen={noop}
        onMarkRead={noop}
        onDelete={noop}
      />
    </ul>
  );
  const surface = (host: ParentNode) => host.querySelector('[data-notification-title]')?.closest('button, a') ?? null;

  test('non lue, elle se touche ; lue, elle n’est plus un contrôle', async () => {
    expect(surface(await mounter.mount(row('un_type_sans_ecran', false)))).not.toBeNull();
    expect(surface(await mounter.mount(row('un_type_sans_ecran', true)))).toBeNull();
  });

  test('lue au clavier, elle garde le focus, et ne cesse d’être un contrôle qu’une fois quittée', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(row('un_type_sans_ecran', false)));
      const button = surface(host) as HTMLButtonElement | null;
      await act(async () => button?.focus());
      await act(async () => root.render(row('un_type_sans_ecran', true)));
      expect(button).not.toBeNull();
      expect(document.activeElement).toBe(button);
      await act(async () => button?.blur());
      expect(surface(host)).toBeNull();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  test('lue, elle reste un bouton quand la toucher répond encore : « Tout va bien ? », « Tu as la charge ? »', async () => {
    expect(surface(await mounter.mount(row('wellness_check', true)))).not.toBeNull();
    expect(surface(await mounter.mount(row('device_battery_ask', true)))).not.toBeNull();
  });
});
