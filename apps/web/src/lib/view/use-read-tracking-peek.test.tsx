import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useBackDismiss } from './use-back-dismiss';
import { useReadTracking } from './use-read-tracking';

/**
 * ÉPIER NE MARQUE RIEN LU (#26258) — ni le bas du fil atteint, ni la feuille
 * qui se ferme, ni le Résumé quitté. Répondre met fin à l'épiage : la lecture
 * part à l'instant, puis suit sa règle, la feuille de l'aperçu ne comptant pas
 * comme une couche posée sur le fil qu'elle porte.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let enter: (intersecting: boolean) => void = () => undefined;
let nativeObserver: typeof IntersectionObserver | undefined;

class HandObserver {
  constructor(callback: IntersectionObserverCallback) {
    enter = (isIntersecting) => callback([{ isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  observe(): void {}
  disconnect(): void {}
}

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;
let marks: readonly string[] = [];

beforeEach(() => {
  nativeObserver = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = HandObserver as unknown as typeof IntersectionObserver;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  marks = [];
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  if (nativeObserver !== undefined) globalThis.IntersectionObserver = nativeObserver;
});

type Shown = { readonly peeking: boolean; readonly last?: string; readonly summary?: boolean; readonly viewer?: boolean };

function Layer() {
  useBackDismiss(() => undefined);
  return null;
}

function Thread({ peeking, last = 'm1', summary = false }: Shown) {
  const scroller = useRef<HTMLElement | null>(null);
  const { sentinelRef } = useReadTracking({
    scroller,
    conversationId: 'c1',
    lastMessageId: last,
    enabled: !summary,
    summaryShown: summary,
    peeking,
    layersBeneath: 1,
    onMark: (_conversationId, boundary) => {
      marks = [...marks, boundary];
    },
  });
  return <main ref={scroller as never}>{summary ? null : <div ref={sentinelRef} />}</main>;
}

function Sheet(props: Shown) {
  useBackDismiss(() => undefined);
  return (
    <>
      <Thread {...props} />
      {props.viewer === true ? <Layer /> : null}
    </>
  );
}

const show = (props: Shown) => act(() => root.render(<Sheet {...props} />));

describe('l’aperçu épié', () => {
  test('le bas du fil atteint, un message arrivé et la fermeture ne marquent rien', () => {
    show({ peeking: true });
    act(() => enter(true));
    show({ peeking: true, last: 'm2' });
    act(() => void window.dispatchEvent(new Event('focus')));
    act(() => root.render(null));
    expect(marks).toEqual([]);
  });

  test('le Résumé quitté, ou l’aperçu fermé sur lui, ne marque rien', () => {
    show({ peeking: true, summary: true });
    show({ peeking: true });
    show({ peeking: true, summary: true });
    act(() => root.render(null));
    expect(marks).toEqual([]);
  });
});

describe('répondre depuis l’aperçu', () => {
  test('marque lu à l’instant, où que soit le défilement, et une seule fois', () => {
    show({ peeking: true });
    show({ peeking: false });
    act(() => enter(true));
    expect(marks).toEqual(['m1']);
  });

  test('ensuite la lecture suit sa règle : le bas du fil compte, une visionneuse par-dessus le suspend', () => {
    show({ peeking: true });
    act(() => enter(true));
    show({ peeking: false });
    show({ peeking: false, last: 'm2' });
    show({ peeking: false, last: 'm2', viewer: true });
    show({ peeking: false, last: 'm3', viewer: true });
    expect(marks).toEqual(['m1', 'm2']);
    show({ peeking: false, last: 'm3' });
    expect(marks).toEqual(['m1', 'm2', 'm3']);
  });
});
