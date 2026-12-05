import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { CallMedia } from '@/lib/calls/call-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallDialButton } from './call-dial-button';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounted: { readonly root: Root; readonly el: HTMLDivElement }[] = [];

afterEach(() => {
  installHapticsDriver(null);
  mounted.splice(0).forEach(({ root, el }) => {
    act(() => root.unmount());
    el.remove();
  });
});

const listenCues = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

function mount(props: { readonly busy?: CallMedia | null; readonly disabled?: boolean } = {}): { readonly el: HTMLDivElement; readonly dialed: CallMedia[] } {
  const dialed: CallMedia[] = [];
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  act(() => {
    root.render(<CallDialButton language="fr" media="video" label="Rappeler Ada" onDial={(media) => dialed.push(media)} {...props} />);
  });
  return { el, dialed };
}

const trigger = (el: HTMLElement): HTMLButtonElement => {
  const found = el.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  if (found === null) throw new Error('aucun bouton');
  return found;
};

const items = (el: HTMLElement): HTMLButtonElement[] => [...el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

describe('le bouton de rappel ouvre le choix vocal ou vidéo, comme CallRowDialButton d’iOS', () => {
  test('un seul bouton nommé, fermé au repos', () => {
    const { el } = mount();
    expect(trigger(el).getAttribute('aria-label')).toBe('Rappeler Ada');
    expect(trigger(el).getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('[role="menu"]')).toBeNull();
  });

  test('le toucher ouvre deux entrées, « Appel vocal » puis « Appel vidéo », et donne le focus à la première', async () => {
    const { el } = mount();
    act(() => trigger(el).click());
    await nextFrame();
    expect(trigger(el).getAttribute('aria-expanded')).toBe('true');
    expect(items(el).map((item) => item.textContent?.trim())).toEqual(['Appel vocal', 'Appel vidéo']);
    expect(document.activeElement).toBe(items(el)[0] ?? null);
  });

  test('choisir « Appel vidéo » appelle en vidéo, avec un haptique franc, et ferme le menu', () => {
    const cues = listenCues();
    const { el, dialed } = mount();
    act(() => trigger(el).click());
    act(() => items(el)[1]?.click());
    expect(dialed).toEqual(['video']);
    expect(cues).toContain('medium');
    expect(el.querySelector('[role="menu"]')).toBeNull();
  });

  test('Échap ferme le menu et rend le focus au bouton', () => {
    const { el } = mount();
    act(() => trigger(el).click());
    act(() => {
      items(el)[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(el.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger(el));
  });

  test('les flèches passent d’une entrée à l’autre', async () => {
    const { el } = mount();
    act(() => trigger(el).click());
    await nextFrame();
    act(() => {
      items(el)[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement).toBe(items(el)[1] ?? null);
  });

  test('occupé, le bouton le dit et ne s’ouvre plus ; désactivé, il ne s’ouvre pas', () => {
    const busy = mount({ busy: 'audio', disabled: true });
    expect(trigger(busy.el).getAttribute('aria-busy')).toBe('true');
    expect(trigger(busy.el).disabled).toBe(true);
    act(() => trigger(busy.el).click());
    expect(busy.el.querySelector('[role="menu"]')).toBeNull();
  });
});
