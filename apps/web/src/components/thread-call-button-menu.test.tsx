import { act } from 'react';
import { readFileSync } from 'node:fs';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadCallButton } from './thread-call-button';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  host = null;
  root = null;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mount = () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root?.render(<ThreadCallButton conversationId="c-1" title="Amina" avatar={null} group={false} />));
  return host;
};

const toggle = (el: HTMLElement) => act(() => el.querySelector<HTMLButtonElement>('[data-thread-call="menu"]')?.click());

describe('le menu d’appel de l’en-tête entre et sort comme le chip de lecture voisin', () => {
  test('ouvert, il porte le mouvement de couche ; ses deux lignes répondent à l’appui', () => {
    const el = mount();
    toggle(el);
    const menu = el.querySelector<HTMLElement>('[role="menu"]');
    expect(menu?.hasAttribute('data-layer-motion')).toBe(true);
    expect(menu?.hasAttribute('data-leaving')).toBe(false);
    const rows = [...(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    expect(rows.length).toBe(2);
    expect(rows.every((row) => row.classList.contains('menu-row-press'))).toBe(true);
  });

  test('refermé, il sort en fondu avant de quitter le document', async () => {
    const el = mount();
    toggle(el);
    toggle(el);
    expect(el.querySelector('[role="menu"]')?.hasAttribute('data-leaving')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(el.querySelector('[role="menu"]')).toBeNull();
  });
});

describe('le retour matériel referme le menu du fil, sans quitter le fil (#18314)', () => {
  test('popstate ⇒ le menu sort en fondu avant de quitter le document', async () => {
    const el = mount();
    toggle(el);
    expect(el.querySelector('[role="menu"]')).not.toBeNull();
    expect(typeof (window.history.state as { backDismiss?: unknown } | null)?.backDismiss).toBe('string');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(el.querySelector('[role="menu"]')?.hasAttribute('data-leaving')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(el.querySelector('[role="menu"]')).toBeNull();
    expect(el.querySelector('[data-thread-call="menu"]')).not.toBeNull();
  });

  test('Échap referme le menu seulement quand il est la couche du dessus', () => {
    const el = mount();
    toggle(el);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(el.querySelector('[role="menu"]')?.hasAttribute('data-leaving')).toBe(true);
  });
});

describe('une ligne de menu pressée se voile', () => {
  const css = readFileSync(new URL('../styles/thread-menu.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  test('au toucher, la ligne du menu du message et la ligne d’appel prennent un voile immédiat', () => {
    expect(css).toMatch(/\.message-menu-list > button:active:not\(:disabled\)[^{]*\{[^}]*background-color:\s*color-mix\(in srgb, transparent, currentColor 8%\)/);
    expect(css).toMatch(/\.menu-row-press:active:not\(:disabled\)/);
  });

  test('au survol d’un pointeur fin, le même voile s’installe en douceur', () => {
    expect(css).toMatch(/@media \(hover: hover\)\s*\{[^@]*\.message-menu-list > button:hover:not\(:disabled\)/);
    expect(css).toMatch(/transition:\s*background-color 200ms ease/);
  });
});
