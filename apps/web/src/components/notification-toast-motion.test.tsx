import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { meeshyMotionRecipe } from '@/components/kit/meeshy-motion';
import { loadNotificationRowCatalog } from '@/lib/i18n-notification-row-catalog';
import { closeConversationPreview } from '@/lib/notifications/conversation-preview';
import type { NotificationRecord } from '@/lib/notifications/record';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter } from '@/test-support/act-mount';
import { stubPrototype } from '@/test-support/prototype-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { NotificationBanner } from './notification-toast';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadNotificationRowCatalog('fr');
});

afterEach(() => {
  mounter.unmountAll();
  installHapticsDriver(null);
  closeConversationPreview();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const record: NotificationRecord = {
  id: 'n1',
  type: 'new_message',
  title: 'Grace',
  content: 'Salut',
  actor: { id: 'u-grace', username: 'grace', displayName: 'Grace', avatar: null },
  context: { conversationId: 'c1', conversationTitle: 'Les amateurs', conversationType: 'group' },
  metadata: {},
  state: { isRead: false, createdAt: '2026-09-30T09:59:58.000Z' },
};

const pointer = (type: string, y: number) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: y, pointerId: 4, pointerType: 'touch', isPrimary: true });
const card = (host: ParentNode) => host.querySelector<HTMLElement>('[data-banner-card]');
const ended = (property: string) => Object.defineProperty(new Event('transitionend', { bubbles: true }), 'propertyName', { value: property });

describe('la bannière in-app bouge sur les ressorts du kit, comme RootSharedLayers', () => {
  test('elle entre sur le ressort « travel » du kit, jamais sur une courbe écrite à la main', async () => {
    const played: KeyframeAnimationOptions[] = [];
    const original = HTMLElement.prototype.animate;
    const rendre = stubPrototype(HTMLElement.prototype, 'animate', function animate(this: HTMLElement, _frames: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
      if (typeof options === 'object') played.push(options);
      return original.call(this, _frames, options);
    });
    try {
      await mounter.mount(<NotificationBanner notification={record} onDismiss={noop} />);
    } finally {
      rendre();
    }
    const travel = meeshyMotionRecipe('travel');
    expect(played[0]?.easing).toBe(travel.easing);
    expect(played[0]?.duration).toBe(travel.durationMs);
  });

  test('sans doigt posé, la carte revient sur le ressort du kit ; sous le doigt, elle suit sans retard', async () => {
    const host = await mounter.mount(<NotificationBanner notification={record} onDismiss={noop} />);
    expect(card(host)?.style.transition).toContain('var(--motion-morph)');
    await act(async () => card(host)?.dispatchEvent(pointer('pointerdown', 100)));
    await act(async () => card(host)?.dispatchEvent(pointer('pointermove', 90)));
    expect(card(host)?.style.transition).toBe('none');
    await act(async () => card(host)?.dispatchEvent(pointer('pointerup', 92)));
    expect(card(host)?.style.transition).toContain('var(--motion-morph)');
  });

  test('fermée, elle remonte hors champ en fondu, puis s’en va, une fois', async () => {
    let dismissed = 0;
    const host = await mounter.mount(<NotificationBanner notification={record} onDismiss={() => (dismissed += 1)} />);
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-banner-dismiss]'));
    expect(dismissed).toBe(0);
    expect(card(host)?.hasAttribute('data-banner-leaving')).toBe(true);
    expect(card(host)?.style.transform).toBe('translateY(-110%)');
    expect(card(host)?.style.opacity).toBe('0');
    await act(async () => card(host)?.dispatchEvent(ended('transform')));
    await act(async () => card(host)?.dispatchEvent(ended('opacity')));
    expect(dismissed).toBe(1);
  });

  test('tirer vers le bas se sent au franchissement du seuil de l’aperçu, une fois', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const host = await mounter.mount(<NotificationBanner notification={record} onDismiss={noop} />);
    await act(async () => card(host)?.dispatchEvent(pointer('pointerdown', 100)));
    await act(async () => card(host)?.dispatchEvent(pointer('pointermove', 120)));
    expect(cues).toEqual([]);
    await act(async () => card(host)?.dispatchEvent(pointer('pointermove', 150)));
    await act(async () => card(host)?.dispatchEvent(pointer('pointermove', 160)));
    expect(cues).toEqual(['light']);
  });

  test('toucher la carte la fait partir par la même sortie animée, puis s’en va une fois', async () => {
    let dismissed = 0;
    const host = await mounter.mount(<NotificationBanner notification={{ ...record, context: {} }} onDismiss={() => (dismissed += 1)} />);
    await mounter.click(card(host)?.querySelector<HTMLButtonElement>('button:not([data-banner-dismiss])') ?? null);
    expect(card(host)?.hasAttribute('data-banner-leaving')).toBe(true);
    expect(dismissed).toBe(0);
    await act(async () => card(host)?.dispatchEvent(ended('transform')));
    await act(async () => card(host)?.dispatchEvent(ended('opacity')));
    expect(dismissed).toBe(1);
  });

  test('tirer vers le bas ouvre l’aperçu et la carte part par la sortie animée', async () => {
    let dismissed = 0;
    const host = await mounter.mount(<NotificationBanner notification={record} onDismiss={() => (dismissed += 1)} />);
    await act(async () => card(host)?.dispatchEvent(pointer('pointerdown', 100)));
    await act(async () => card(host)?.dispatchEvent(pointer('pointermove', 170)));
    await act(async () => card(host)?.dispatchEvent(pointer('pointerup', 170)));
    expect(card(host)?.hasAttribute('data-banner-leaving')).toBe(true);
    expect(dismissed).toBe(0);
    await act(async () => card(host)?.dispatchEvent(ended('opacity')));
    expect(dismissed).toBe(1);
  });

  test('le ✕ s’enfonce sous le doigt et se sent', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const host = await mounter.mount(<NotificationBanner notification={record} onDismiss={noop} />);
    const dismiss = host.querySelector<HTMLButtonElement>('[data-banner-dismiss]');
    expect(dismiss?.classList.contains('btn-press')).toBe(true);
    await mounter.click(dismiss);
    expect(cues).toEqual(['light']);
  });
});

describe('un seul Échap ne ferme que la bannière, posée au-dessus de tout (#18330)', () => {
  const escapeFrom = (target: EventTarget) => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => void target.dispatchEvent(event));
    return event;
  };

  test('la couche ouverte dessous ne reçoit pas la frappe, et sa fermeture native est annulée', async () => {
    const heard: string[] = [];
    const host = await mounter.mount(
      <div onKeyDown={(event) => heard.push(event.key)}>
        <button type="button">dessous</button>
        <NotificationBanner notification={record} onDismiss={noop} />
      </div>,
    );
    const beneath = host.querySelector('button');
    if (beneath === null) throw new Error('couche absente');
    expect(escapeFrom(beneath).defaultPrevented).toBe(true);
    expect(card(host)?.hasAttribute('data-banner-leaving')).toBe(true);
    expect(heard).toEqual([]);
    escapeFrom(beneath);
    expect(heard).toEqual(['Escape']);
  });

  test('retirée de la vue, elle n’avale aucune frappe', async () => {
    const host = await mounter.mount(<NotificationBanner notification={record} onDismiss={noop} withdrawn />);
    expect(escapeFrom(document.body).defaultPrevented).toBe(false);
    expect(card(host)?.hasAttribute('data-banner-leaving')).toBe(false);
  });
});
