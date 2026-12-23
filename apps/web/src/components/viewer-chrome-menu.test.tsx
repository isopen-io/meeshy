import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { stubGlobal } from '@/test-support/global-patch';
import { patchPrototype } from '@/test-support/prototype-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ViewerMenu, type ViewerMenuItem } from './viewer-chrome-menu';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | undefined;
let root: Root | undefined;

afterEach(async () => {
  if (root !== undefined) await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  document.documentElement.removeAttribute('dir');
});

async function mount(node: ReactElement): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(node));
  return container;
}

const PANEL_WIDTH = 192;
let rendreMesures: readonly (() => void)[] = [];

afterEach(() => {
  rendreMesures.forEach((rendre) => rendre());
  rendreMesures = [];
});

/** La géométrie posée à la main : happy-dom ne met rien en page. */
function placeButton(view: HTMLElement, box: { readonly left: number; readonly right: number }): void {
  const button = view.querySelector<HTMLElement>('[data-viewer-menu-button]')!;
  button.getBoundingClientRect = () => ({ left: box.left, right: box.right, top: 60, bottom: 104, width: box.right - box.left, height: 44, x: box.left, y: 60, toJSON: () => ({}) }) as DOMRect;
  rendreMesures = [
    ...rendreMesures,
    patchPrototype(HTMLElement.prototype, 'offsetWidth', { get: () => PANEL_WIDTH }),
    patchPrototype(HTMLElement.prototype, 'offsetHeight', { get: () => 120 }),
  ];
}

const item = (key: string, extra: Partial<ViewerMenuItem> = {}): ViewerMenuItem => ({ key, label: key, glyph: null, onSelect: () => undefined, ...extra });

async function openAt(box: { readonly left: number; readonly right: number }): Promise<HTMLElement> {
  rendreMesures = [...rendreMesures, stubGlobal(globalThis, 'innerWidth', 390)];
  const view = await mount(<ViewerMenu label="Plus" items={[item('save')]} />);
  placeButton(view, box);
  await act(async () => view.querySelector<HTMLElement>('[data-viewer-menu-button]')!.click());
  return view.querySelector<HTMLElement>('[role="menu"]')!;
}

describe('ViewerMenu — le panneau tient dans la largeur (#21819)', () => {
  test('ouvert près du bord de début, il revient dans la fenêtre', async () => {
    const menu = await openAt({ left: 120, right: 164 });
    expect(menu.style.right).toBe('-36px');
  });

  test('ouvert près du bord de fin, il reste aligné sur son bouton', async () => {
    const menu = await openAt({ left: 300, right: 344 });
    expect(menu.style.right).toBe('');
    expect(menu.style.left).toBe('');
  });

  test('en RTL, ouvert près du bord de fin, il recule dans la fenêtre', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const menu = await openAt({ left: 260, right: 304 });
    expect(menu.style.left).toBe('-70px');
  });
});

describe('ViewerMenu — les sections sont séparées comme sur iOS (#21820)', () => {
  test('un filet sépare deux sections, muet pour le lecteur d’écran', async () => {
    const view = await mount(
      <ViewerMenu
        label="Plus"
        items={[
          item('fullscreen', { section: 'reading' }),
          item('save', { section: 'making' }),
          item('share', { section: 'making' }),
          item('report', { section: 'acting' }),
        ]}
      />,
    );
    await act(async () => view.querySelector<HTMLElement>('[data-viewer-menu-button]')!.click());
    const order = [...view.querySelector('[role="menu"]')!.children].map((node) => node.getAttribute('data-viewer-menu-item') ?? (node.hasAttribute('data-viewer-menu-separator') ? '—' : '?'));
    expect(order).toEqual(['fullscreen', '—', 'save', 'share', '—', 'report']);
    view.querySelectorAll('[data-viewer-menu-separator]').forEach((rule) => expect(rule.getAttribute('aria-hidden')).toBe('true'));
  });

  test('une section dont aucune entrée n’a d’effet ne laisse pas de filet', async () => {
    const view = await mount(<ViewerMenu label="Plus" items={[item('fullscreen', { section: 'reading' }), item('save', { section: 'making', onSelect: undefined }), item('report', { section: 'acting' })]} />);
    await act(async () => view.querySelector<HTMLElement>('[data-viewer-menu-button]')!.click());
    expect(view.querySelectorAll('[data-viewer-menu-separator]').length).toBe(1);
  });

  test('sans section, aucun filet', async () => {
    const view = await mount(<ViewerMenu label="Plus" items={[item('save'), item('share')]} />);
    await act(async () => view.querySelector<HTMLElement>('[data-viewer-menu-button]')!.click());
    expect(view.querySelectorAll('[data-viewer-menu-separator]').length).toBe(0);
  });
});
