import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ConversationReadingMode } from '@meeshy/shared/types/reading-modes';

import { messagesOf } from '@/lib/api/fixtures';
import type { PlacedMessage } from '@/lib/grouping';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { simulateLayout } from '@/test-support/simulated-layout';
import { useThreadVirtualizer } from './use-thread-virtualizer';

/**
 * EN RÉSUMÉ, LE FIL NE MONTE AUCUNE RANGÉE : son virtualiseur n'a rien à
 * suivre, et un défilement ne doit rien re-rendre (#5783).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const PLACED: readonly PlacedMessage[] = Array.from({ length: 60 }, (_, index) => {
  const [message] = messagesOf('c-amina');
  if (message === undefined) throw new Error('le corpus ne sert aucun message');
  return { message: { ...message, id: `m-${index}` }, head: true, tail: true, opensDay: null };
});
let mounted: { readonly root: Root; readonly container: HTMLElement } | null = null;

let restoreLayout: () => void = () => {};

beforeAll(() => {
  ensureHappyDomRegistered();
  restoreLayout = simulateLayout({ height: 600, width: 390 });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
});
afterAll(async () => {
  restoreLayout();
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

function mount(initial: ConversationReadingMode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  const seen = { renders: 0, rows: 0 };
  function Host({ mode }: { readonly mode: ConversationReadingMode }) {
    const scroller = useRef<HTMLElement | null>(null);
    const virtualizer = useThreadVirtualizer({ scroller, placed: PLACED, mode });
    seen.renders += 1;
    seen.rows = virtualizer.getVirtualItems().length;
    return (
      <main
        ref={(node) => {
          scroller.current = node;
        }}
      />
    );
  }
  const render = (mode: ConversationReadingMode): void => act(() => root.render(<Host mode={mode} />));
  render(initial);
  const scroll = (top: number): void => {
    const main = container.querySelector('main');
    if (main === null) throw new Error('le défileur manque');
    act(() => {
      main.scrollTop = top;
      main.dispatchEvent(new Event('scroll'));
    });
  };
  return { seen, render, scroll };
}

describe('useThreadVirtualizer — le défilement ne re-rend que ce qui a des rangées', () => {
  test('en Résumé, défiler ne re-rend rien', () => {
    const { seen, scroll } = mount('summary');
    const before = seen.renders;
    [120, 640, 1500, 0].forEach(scroll);
    expect(seen.renders).toBe(before);
  });

  test('en Script, défiler fait glisser la fenêtre de rangées', () => {
    const { seen, scroll } = mount('script');
    expect(seen.rows).toBeGreaterThan(0);
    const before = seen.renders;
    scroll(1500);
    expect(seen.renders).toBeGreaterThan(before);
  });

  test('quitter le Résumé rend ses rangées au fil', () => {
    const { seen, render } = mount('summary');
    render('script');
    expect(seen.rows).toBeGreaterThan(0);
  });
});
