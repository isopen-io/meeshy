import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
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

describe('le rappel reste entier et se voit (#21935)', () => {
  const placeAt = (el: HTMLElement, bottom: number) => {
    const button = trigger(el);
    button.getBoundingClientRect = () => ({ top: bottom - 44, bottom, left: 0, right: 44, width: 44, height: 44, x: 0, y: bottom - 44, toJSON: () => ({}) }) as DOMRect;
    return button;
  };

  test('collé au bas de son conteneur qui défile, le menu s’ouvre au-dessus du bouton', () => {
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 400, left: 0, right: 320, width: 320, height: 400, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(scroller);
    const { el } = mount();
    scroller.appendChild(el);
    act(() => placeAt(el, 396).click());
    const menu = el.querySelector<HTMLElement>('[role="menu"]');
    expect(menu?.className.split(' ')).toContain('bottom-full');
    expect(menu?.className.split(' ')).not.toContain('top-full');
    scroller.remove();
  });

  test('avec de la place dessous, il s’ouvre dessous', () => {
    const { el } = mount();
    act(() => placeAt(el, 100).click());
    const menu = el.querySelector<HTMLElement>('[role="menu"]');
    expect(menu?.className.split(' ')).toContain('top-full');
  });

  test('le glyphe repose sur un disque teinté de la marque, comme le cercle d’iOS', () => {
    const html = renderToStaticMarkup(<CallDialButton language="fr" media="audio" label="Rappeler Ada" onDial={() => undefined} />);
    expect(html).toMatch(/aria-haspopup="menu"[^>]*style="[^"]*background-color:color-mix\(in srgb, var\(--color-ios-brand\) 12%, transparent\)/);
  });
});
