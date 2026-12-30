import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadNotificationRowCatalog } from '@/lib/i18n-notification-row-catalog';
import { closeConversationPreview, conversationPreviewStore, openConversationPreview } from '@/lib/notifications/conversation-preview';
import { createRouter, navigate } from '@/lib/router';
import { SHEET_MOTION_MS } from '@/lib/view/dialog-exit';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubReducedMotion } from '@/test-support/match-media';

import { useHeldConversationPreview } from './conversation-preview-host';
import { ConversationPreviewSheet } from './conversation-preview-sheet';

/**
 * L'APERÇU D'UNE CONVERSATION ENTRE ET SORT EN MOUVEMENT (#18324) — fermé, il redescend le temps d'une feuille ; la
 * page dessous est rendue tout de suite, et une navigation ne le laisse pas survivre par-dessus le fil complet.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
let restoreMotion = () => {};
let page: HTMLElement;

function Host() {
  const shown = useHeldConversationPreview();
  return shown.value === null ? null : (
    <ConversationPreviewSheet conversationId={shown.value} leaving={shown.leaving} onClose={closeConversationPreview}>
      <p>fil</p>
    </ConversationPreviewSheet>
  );
}

const { Router } = createRouter(
  { a: { pattern: '/a', screen: async () => ({ default: () => null }) }, b: { pattern: '/b', screen: async () => ({ default: () => null }) } },
  () => null,
);

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/a' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadNotificationRowCatalog('fr');
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  mounter.unmountAll();
  act(() => closeConversationPreview());
  page.remove();
  restoreMotion();
  restoreMotion = () => {};
});

const sheet = () => document.querySelector<HTMLElement>('[data-conversation-preview]');
const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
const open = async () => {
  navigate('/a');
  page = document.createElement('div');
  page.id = 'root';
  document.body.appendChild(page);
  await mounter.mount(<Router skeleton={null} wrap={(children) => <>{children}<Host /></>} />);
  await act(async () => openConversationPreview('c1'));
};
const pointer = (type: string, clientY: number) => new PointerEvent(type, { bubbles: true, button: 0, clientX: 40, clientY, pointerId: 1 });

describe('la sortie de l’aperçu (#18324)', () => {
  test('fermé, il redescend, inerte, puis s’en va ; la page est rendue dès le premier instant', async () => {
    await open();
    expect(page.hasAttribute('inert')).toBe(true);

    await act(async () => closeConversationPreview());

    expect(sheet()?.hasAttribute('data-leaving')).toBe(true);
    expect(sheet()?.hasAttribute('inert')).toBe(true);
    expect(page.hasAttribute('inert')).toBe(false);
    expect(page.style.isolation).toBe('');

    await wait(SHEET_MOTION_MS + 40);
    expect(sheet()).toBeNull();
  });

  test('sous « Réduire les animations », il s’en va tout de suite', async () => {
    await open();
    restoreMotion = stubReducedMotion(true);
    await act(async () => closeConversationPreview());
    expect(sheet()).toBeNull();
  });

  test('une navigation ne le laisse pas survivre par-dessus l’écran suivant', async () => {
    await open();
    await act(async () => navigate('/b'));
    expect(conversationPreviewStore.getState().conversationId).toBeNull();
    expect(sheet()).toBeNull();
  });

  test('rouvert pendant sa sortie, il reprend sans remonter', async () => {
    await open();
    const first = sheet();
    await act(async () => closeConversationPreview());
    await act(async () => openConversationPreview('c1'));
    await wait(SHEET_MOTION_MS + 40);
    expect(sheet()).toBe(first);
    expect(sheet()?.hasAttribute('data-leaving')).toBe(false);
    expect(page.hasAttribute('inert')).toBe(true);
  });

  test('lâchée sous le seuil, la feuille revient en glissant ; tirée, elle suit le doigt sans retard', async () => {
    await open();
    const grabber = document.querySelector('[data-preview-grabber]')!;
    const panel = document.querySelector<HTMLElement>('[data-preview-panel]');
    act(() => {
      grabber.dispatchEvent(pointer('pointerdown', 10));
      grabber.dispatchEvent(pointer('pointermove', 60));
    });
    expect(panel?.style.transform).toBe('translateY(50px)');
    expect(panel?.style.transition).toBe('none');

    act(() => void grabber.dispatchEvent(pointer('pointerup', 60)));
    expect(panel?.style.transform).toBe('');
    expect(panel?.style.transition).toContain(`transform ${SHEET_MOTION_MS}ms`);
  });
});
