import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useThreadScene } from './scene';

/**
 * UN TOUCHER SUR L'ÉLUE NE DÉPLACE PAS L'ÉLECTION (#26314) — traduire depuis la
 * bande change la hauteur du texte ; le navigateur compense par un `scroll`
 * natif, et le `touchstart` du toucher vient d'ouvrir une intention de défilement.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const at = (top: number, height: number): DOMRect => ({ top, bottom: top + height, height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) });

function Host() {
  const frame = useRef<HTMLElement | null>(null);
  const { elected } = useThreadScene(frame, { mode: 'focal' });
  return (
    <main ref={frame} data-elected={elected ?? ''}>
      <div data-row="a"><button type="button">Voir en français</button></div>
      <div data-row="b" />
    </main>
  );
}

const nextFrame = () => act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); });

const mount = async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => root.render(<Host />));
  const main = container.querySelector('main') as HTMLElement;
  const rows = [...main.querySelectorAll<HTMLElement>('[data-row]')];
  const place = (tops: readonly number[]) => rows.forEach((row, i) => { row.getBoundingClientRect = () => at(tops[i] ?? 0, 100); });
  main.getBoundingClientRect = () => at(0, 600);
  Object.defineProperties(main, { scrollHeight: { value: 5000 }, clientHeight: { value: 600 } });
  return { main, place };
};

test('le relayout qui suit un toucher ne déplace pas l’élection, un nouveau défilement si', async () => {
  const { main, place } = await mount();
  place([250, 900]);
  main.dispatchEvent(new Event('touchstart'));
  main.dispatchEvent(new Event('scroll'));
  await nextFrame();
  expect(main.dataset.elected).toBe('a');

  place([-400, 250]);
  main.dispatchEvent(new Event('touchstart'));
  main.querySelector('button')?.dispatchEvent(new Event('click', { bubbles: true }));
  main.dispatchEvent(new Event('scroll'));
  await nextFrame();
  expect(main.dataset.elected).toBe('a');

  main.dispatchEvent(new Event('touchstart'));
  main.dispatchEvent(new Event('scroll'));
  await nextFrame();
  expect(main.dataset.elected).toBe('b');
});
