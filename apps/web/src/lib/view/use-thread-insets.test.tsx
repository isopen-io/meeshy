import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { safeAreaInsets } from './safe-area';
import { threadInsets } from './thread-insets';
import { useThreadInsets } from './use-thread-insets';

/**
 * LE COMPOSEUR QUI GRANDIT NE RE-REND PAS LE FIL (#22414).
 *
 * Profil du 2026-12-06 (Chromium, processeur ×4) : quand la ligne passe à la
 * suivante, le composeur grandit, et la réserve basse du défileur passait par
 * un état de l'écran du fil — tout le fil se re-rendait (40 ms de script), plus
 * une longue image. Les réserves ne sont que des variables CSS : elles se posent
 * sur l'hôte, sans rendu.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const RealResizeObserver = globalThis.ResizeObserver;

type Observed = { readonly callback: ResizeObserverCallback; readonly target: Element };
const observers: Observed[] = [];

class FakeResizeObserver {
  private readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element) {
    observers.push({ callback: this.callback, target });
  }
  unobserve() {}
  disconnect() {
    for (let i = observers.length - 1; i >= 0; i -= 1) if (observers[i]?.callback === this.callback) observers.splice(i, 1);
  }
}

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  globalThis.ResizeObserver = RealResizeObserver;
  await releaseHappyDomIfRegistered();
});

const mounted: { root: Root; container: HTMLDivElement }[] = [];
afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
  observers.splice(0);
});

const setHeight = (node: Element, height: number) => Object.defineProperty(node, 'offsetHeight', { configurable: true, get: () => height });

const expectedBottom = (height: number) => {
  const safe = safeAreaInsets();
  return `${threadInsets({ bottomEdgeHeight: height, safeAreaTop: safe.top, safeAreaBottom: safe.bottom }).bottom}px`;
};

function mount(params: { readonly withEdge: () => boolean; readonly height: number }) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  const seen = { renders: 0 };
  const host: { current: HTMLDivElement | null } = { current: null };
  function Harness({ edge }: { readonly edge: boolean }) {
    seen.renders += 1;
    const ref = useRef<HTMLDivElement | null>(null);
    host.current = ref.current;
    const { bottomEdgeRef } = useThreadInsets(ref);
    return (
      <div ref={ref} data-testid="host">
        {edge ? (
          <div
            ref={(node) => {
              if (node !== null) setHeight(node, params.height);
              bottomEdgeRef(node);
            }}
          />
        ) : null}
      </div>
    );
  }
  const render = () => act(() => root.render(<Harness edge={params.withEdge()} />));
  render();
  const hostNode = () => container.querySelector<HTMLElement>('[data-testid="host"]');
  return { renders: () => seen.renders, host: hostNode, render };
}

test("la réserve basse est posée sur l'hôte dès le montage, mesurée sur le bord bas", () => {
  const probe = mount({ withEdge: () => true, height: 64 });
  expect(probe.host()?.style.getPropertyValue('--thread-pad-bottom')).toBe(expectedBottom(64));
  expect(probe.host()?.style.getPropertyValue('--thread-pad-top')).not.toBe('');
});

test('le composeur qui grandit met la réserve à jour sans re-rendre le fil', () => {
  const probe = mount({ withEdge: () => true, height: 64 });
  const renders = probe.renders();
  const edge = observers[0];
  expect(edge).toBeDefined();
  setHeight(edge!.target, 86);
  act(() => edge!.callback([], edge as unknown as ResizeObserver));

  expect(probe.host()?.style.getPropertyValue('--thread-pad-bottom')).toBe(expectedBottom(86));
  expect(probe.renders()).toBe(renders);
});

test('le bord bas qui se démonte rend la réserve de repli (Résumé Vivant)', () => {
  let edge = true;
  const probe = mount({ withEdge: () => edge, height: 64 });
  edge = false;
  probe.render();
  expect(probe.host()?.style.getPropertyValue('--thread-pad-bottom')).toBe(expectedBottom(0));
});
