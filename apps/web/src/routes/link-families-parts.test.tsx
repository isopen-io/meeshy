import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { RowMore } from './link-families-parts';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/links' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  mounter.unmountAll();
});

async function openMenu(selected: { current: string | null }): Promise<HTMLDivElement> {
  const host = await mounter.mount(
    <RowMore
      label="Plus"
      items={[
        { name: 'share', label: 'Partager', glyph: <span aria-hidden="true">↗</span>, tint: 'var(--accent)', onSelect: () => void (selected.current = 'share') },
        { name: 'delete', label: 'Supprimer', glyph: <span aria-hidden="true">✕</span>, tint: 'var(--color-error)', onSelect: () => void (selected.current = 'delete') },
      ]}
    />,
  );
  await mounter.click(host.querySelector<HTMLButtonElement>('[data-row-action="more"]'));
  expect(host.querySelector('[data-row-action="delete"]')).not.toBeNull();
  return host;
}

const exitPlayed = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 60));
  });

const expanded = (host: HTMLDivElement): string | null => host.querySelector<HTMLButtonElement>('[data-row-action="more"]')?.getAttribute('aria-expanded') ?? null;

describe('RowMore — le retour ferme le menu d’abord', () => {
  test('popstate (retour matériel) ferme le menu, sans quitter la page', async () => {
    const selected = { current: null as string | null };
    const host = await openMenu(selected);
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(expanded(host)).toBe('false');
    /* Le menu joue sa sortie, puis quitte le DOM. */
    await exitPlayed();
    expect(host.querySelector('[data-row-action="delete"]')).toBeNull();
  });

  test('Échap ferme le menu', async () => {
    const selected = { current: null as string | null };
    const host = await openMenu(selected);
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(expanded(host)).toBe('false');
    /* Le menu joue sa sortie, puis quitte le DOM. */
    await exitPlayed();
    expect(host.querySelector('[data-row-action="delete"]')).toBeNull();
  });

  test('un toucher hors du menu le ferme', async () => {
    const selected = { current: null as string | null };
    const host = await openMenu(selected);
    act(() => {
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    expect(expanded(host)).toBe('false');
  });

  test('un choix ferme le menu et appelle le geste', async () => {
    const selected = { current: null as string | null };
    const host = await openMenu(selected);
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-row-action="delete"]'));
    expect(selected.current).toBe('delete');
    expect(expanded(host)).toBe('false');
  });

  test('la fermeture joue une sortie : le menu reste monté, data-leaving, un instant', async () => {
    const selected = { current: null as string | null };
    const host = await openMenu(selected);
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    const menu = host.querySelector<HTMLElement>('[role="group"]');
    expect(menu).not.toBeNull();
    expect(menu?.hasAttribute('data-leaving')).toBe(true);
    expect(expanded(host)).toBe('false');
  });
});
