import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { CallModeration } from '@/lib/calls/call-moderation';
import type { CallMember } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallModerationMenu } from './call-moderation-menu';

/**
 * **LE MENU ET L'ALERTE DE MODÉRATION SONT DES COUCHES DU DESSUS** (#18314) —
 * retour matériel et Échap ferment la couche du dessus, jamais l'écran
 * dessous ; la sortie est gardée montée le temps de son fondu.
 */

const GLYPHS = { more: '…', mute: 'm', remove: 'r' };
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await loadCallControlsCatalog('fr');
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const member = (overrides: Partial<CallMember> = {}): CallMember => ({
  userId: 'u-nadia',
  name: 'Nadia',
  avatar: null,
  micMuted: false,
  cameraOn: false,
  screenSharing: false,
  weakNetwork: false,
  capturing: false,
  link: 'connected',
  ...overrides,
});

const moderation = (log: string[]): CallModeration => ({ canModerate: () => true, mute: (id) => log.push(`mute:${id}`), remove: (id) => log.push(`remove:${id}`) });

const mount = (log: string[] = []) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<CallModerationMenu member={member()} language="fr" moderation={moderation(log)} glyphs={GLYPHS} />));
  const find = (selector: string) => document.querySelector<HTMLElement>(selector);
  const press = (selector: string) => act(() => find(selector)?.click());
  const done = () => {
    act(() => root.unmount());
    host.remove();
  };
  return { find, press, done };
};

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 260))));

describe('modération : retour et Échap ferment la couche du dessus (#18314)', () => {
  test('le menu entre en fondu et le retour le referme en sortie gardée', async () => {
    const view = mount();
    view.press('[data-call-moderate]');
    expect(view.find('[data-call-moderation-menu]')?.hasAttribute('data-layer-motion')).toBe(true);
    expect(view.find('[data-call-moderation-menu]')?.hasAttribute('data-leaving')).toBe(false);
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(view.find('[data-call-moderation-menu]')?.hasAttribute('data-leaving')).toBe(true);
    await settle();
    expect(view.find('[data-call-moderation-menu]')).toBeNull();
    view.done();
  });

  test('Échap (fenêtre) referme le menu sans toucher à l’écran dessous', async () => {
    const view = mount();
    view.press('[data-call-moderate]');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(view.find('[data-call-moderation-menu]')?.hasAttribute('data-leaving')).toBe(true);
    await settle();
    expect(view.find('[data-call-moderation-menu]')).toBeNull();
    view.done();
  });

  test('l’alerte « Retirer » est la couche du dessus : retour et Échap la referment, sortie gardée, sans retirer personne', async () => {
    const log: string[] = [];
    const view = mount(log);
    view.press('[data-call-moderate]');
    view.press('[data-call-remove]');
    expect(view.find('[role="alertdialog"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(view.find('[role="alertdialog"]')?.hasAttribute('data-leaving')).toBe(true);
    await settle();
    expect(view.find('[role="alertdialog"]')).toBeNull();
    expect(log).toEqual([]);
    view.press('[data-call-moderate]');
    view.press('[data-call-remove]');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(view.find('[role="alertdialog"]')?.hasAttribute('data-leaving')).toBe(true);
    await settle();
    expect(view.find('[role="alertdialog"]')).toBeNull();
    expect(log).toEqual([]);
    view.done();
  });
});
