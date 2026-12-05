import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ViewerMenu } from './viewer-chrome-menu';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
const restores: (() => void)[] = [];

afterEach(() => {
  mounter.unmountAll();
  restores.splice(0).forEach((restore) => restore());
  document.documentElement.removeAttribute('dir');
});

const MENU_WIDTH = 192;

function stubGeometry(anchor: { readonly left: number; readonly right: number }): void {
  const proto = window.HTMLElement.prototype;
  const widthDescriptor = Object.getOwnPropertyDescriptor(proto, 'offsetWidth');
  Object.defineProperty(proto, 'offsetWidth', { configurable: true, get: () => MENU_WIDTH });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  const rect = window.HTMLButtonElement.prototype.getBoundingClientRect;
  window.HTMLButtonElement.prototype.getBoundingClientRect = () =>
    ({ left: anchor.left, right: anchor.right, top: 10, bottom: 54, width: anchor.right - anchor.left, height: 44, x: anchor.left, y: 10, toJSON: () => ({}) }) as DOMRect;
  restores.push(() => {
    if (widthDescriptor === undefined) Reflect.deleteProperty(proto, 'offsetWidth');
    else Object.defineProperty(proto, 'offsetWidth', widthDescriptor);
    window.HTMLButtonElement.prototype.getBoundingClientRect = rect;
  });
}

const items = [{ key: 'edit', label: 'Modifier', glyph: null, onSelect: () => undefined }];

async function open(): Promise<HTMLElement> {
  const host = await mounter.mount(<ViewerMenu label="Plus" items={items} />);
  await mounter.click(host.querySelector('[data-viewer-menu-button]'));
  return host.querySelector<HTMLElement>('[data-viewer-menu]')!;
}

describe('ViewerMenu — le panneau tient dans la largeur de la fenêtre', () => {
  test('ouvert depuis un bouton proche du bord de début, il se recale vers la fin', async () => {
    stubGeometry({ left: 120, right: 164 });
    const menu = await open();
    expect(menu.style.right).toBe('-36px');
  });

  test('un panneau qui tient garde son alignement par défaut', async () => {
    stubGeometry({ left: 300, right: 344 });
    const menu = await open();
    expect(menu.style.right).toBe('');
    expect(menu.style.left).toBe('');
  });

  test('en RTL, il se recale vers le début de la fenêtre', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    stubGeometry({ left: 260, right: 304 });
    const menu = await open();
    expect(menu.style.left).toBe('-70px');
  });
});
