import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { Virtualizer } from '@tanstack/react-virtual';

import type { Message } from '@/lib/api/types';
import type { PlacedMessage } from '@/lib/grouping';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { NEAR_BOTTOM_THRESHOLD_PX } from './thread-chrome';
import { useThreadChromeSignals, type ThreadChromeSignals } from './use-thread-chrome-signals';
import { useThreadOpenScroll } from './use-thread-open-scroll';

/**
 * TÉMOIN DE COMPOSITION (#25129) — LA PASTILLE « N NOUVEAUX » COMPTE ENFIN. Le réducteur (`unread-below.ts`) comptait
 * déjà un message reçu loin du bas ; c'est l'ancrage de `useThreadOpenScroll` qui, vingt images durant, ramenait le
 * fil en bas, où le verdict « près du bas » remettait le compte à zéro. Les deux hooks sont donc montés ENSEMBLE, dans
 * l'ordre de `routes/thread.tsx`, sur un défileur dont l'écriture de `scrollTop` ÉMET `scroll` comme un navigateur :
 * sans cela l'ancrage fautif n'atteindrait jamais le verdict, et le témoin serait vert par construction.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const realRequest = globalThis.requestAnimationFrame;
const realCancel = globalThis.cancelAnimationFrame;
const queued: FrameRequestCallback[] = [];

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.requestAnimationFrame = (callback) => queued.push(callback);
  globalThis.cancelAnimationFrame = () => {};
});

afterAll(async () => {
  globalThis.requestAnimationFrame = realRequest;
  globalThis.cancelAnimationFrame = realCancel;
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  queued.length = 0;
});

const VIEWER = 'u-moi';
const TOTAL = 5000;
const VIEWPORT = 800;
const BOTTOM = TOTAL - VIEWPORT;
const FAR = BOTTOM - NEAR_BOTTOM_THRESHOLD_PX - 1000;

const messageOf = (id: string, senderId: string): Message =>
  ({ id, senderId, content: 'contenu', originalLanguage: 'fr', translations: [], createdAt: '2026-12-20T10:00:00.000Z' }) as unknown as Message;
const placedOf = (messages: readonly Message[]): readonly PlacedMessage[] =>
  messages.map((message) => ({ message, head: true, tail: true, opensDay: null }));

const virtualizer = {
  getTotalSize: () => TOTAL,
  getVirtualItems: () => [],
  scrollToIndex: () => {},
} as unknown as Virtualizer<HTMLElement, Element>;

function mountThread(initial: readonly Message[]) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  let captured!: ThreadChromeSignals;
  const geometry = { top: 0, writes: 0 };

  function Harness({ messages }: { readonly messages: readonly Message[] }) {
    const scroller = useRef<HTMLElement | null>(null);
    const placed = placedOf(messages);
    const chrome = useThreadChromeSignals({
      scroller,
      mode: 'focal',
      placed,
      virtualizer,
      messages,
      viewerId: VIEWER,
      group: false,
      readerLanguages: ['fr'],
      noteProgrammaticScroll: () => {},
    });
    useThreadOpenScroll({
      scroller,
      conversationId: 'c-pastille',
      placed,
      unreadBoundary: null,
      ready: true,
      virtualizer,
      onProgrammaticScroll: () => {},
      nearBottom: chrome.nearBottom,
      viewerId: VIEWER,
    });
    captured = chrome;
    const attach = (element: HTMLElement | null) => {
      if (element !== null && !Object.getOwnPropertyDescriptor(element, 'scrollTop')) {
        Object.defineProperty(element, 'clientHeight', { configurable: true, value: VIEWPORT });
        Object.defineProperty(element, 'scrollHeight', { configurable: true, value: TOTAL });
        Object.defineProperty(element, 'scrollTop', {
          configurable: true,
          get: () => geometry.top,
          set: (value: number) => {
            geometry.writes += 1;
            geometry.top = Math.min(value, BOTTOM);
            element.dispatchEvent(new Event('scroll'));
          },
        });
      }
      scroller.current = element;
    };
    return (
      <div ref={chrome.host}>
        <main ref={attach as never} data-fil />
      </div>
    );
  }

  const render = (messages: readonly Message[]) => act(() => root.render(<Harness messages={messages} />));
  const frames = (count: number) =>
    act(() => {
      Array.from({ length: count }).forEach(() => queued.splice(0).forEach((callback) => callback(0)));
    });
  const scrollTo = (top: number) =>
    act(() => {
      const element = container.querySelector('[data-fil]') as HTMLElement;
      element.dispatchEvent(new Event('wheel'));
      geometry.top = top;
      element.dispatchEvent(new Event('scroll'));
    });

  render(initial);
  frames(30);
  return { render, frames, scrollTo, geometry, signals: () => captured };
}

describe('la pastille « N nouveaux » et l’ancrage sur arrivée, montés ensemble (#25129)', () => {
  const base = [messageOf('m-1', 'u-pair'), messageOf('m-2', VIEWER)];

  test('loin du bas : chaque message reçu incrémente la pastille, et le fil ne bouge pas d’un pixel', () => {
    const thread = mountThread(base);
    expect(thread.geometry.top).toBe(BOTTOM);
    thread.scrollTo(FAR);
    const writes = thread.geometry.writes;

    thread.render([...base, messageOf('m-3', 'u-pair')]);
    thread.frames(30);
    expect(thread.signals().scrollButtonUnreadCount).toBe(1);

    thread.render([...base, messageOf('m-3', 'u-pair'), messageOf('m-4', 'u-pair')]);
    thread.frames(30);

    expect(thread.signals().scrollButtonUnreadCount).toBe(2);
    expect(thread.signals().scrollButtonVisible).toBe(true);
    expect(thread.geometry.top).toBe(FAR);
    expect(thread.geometry.writes).toBe(writes);
  });

  test('près du bas : le fil suit, la pastille reste à zéro', () => {
    const thread = mountThread(base);
    thread.scrollTo(BOTTOM - NEAR_BOTTOM_THRESHOLD_PX + 1);
    const writes = thread.geometry.writes;

    thread.render([...base, messageOf('m-3', 'u-pair')]);
    thread.frames(30);

    expect(thread.geometry.top).toBe(BOTTOM);
    expect(thread.geometry.writes).toBeGreaterThan(writes);
    expect(thread.signals().scrollButtonUnreadCount).toBe(0);
  });

  test('loin du bas, MON envoi ramène en bas et remet la pastille à zéro', () => {
    const thread = mountThread(base);
    thread.scrollTo(FAR);
    thread.render([...base, messageOf('m-3', 'u-pair')]);
    thread.frames(30);
    expect(thread.signals().scrollButtonUnreadCount).toBe(1);

    thread.render([...base, messageOf('m-3', 'u-pair'), messageOf('m-4', VIEWER)]);
    thread.frames(30);

    expect(thread.geometry.top).toBe(BOTTOM);
    expect(thread.signals().scrollButtonUnreadCount).toBe(0);
  });

  test('loin du bas, un VOCAL reçu s’écoute depuis la pastille, un appel manqué y montre son glyphe (#21803)', () => {
    const thread = mountThread(base);
    thread.scrollTo(FAR);
    const voice = {
      ...messageOf('m-3', 'u-pair'),
      content: '',
      attachments: [{ id: 'att-v', mimeType: 'audio/mp4', fileUrl: 'https://cdn.meeshy.me/v.m4a', duration: 9_000 }],
    } as unknown as Message;
    thread.render([...base, voice]);
    thread.frames(30);
    expect(thread.signals().scrollButtonUnreadVoice).toEqual({ id: 'att-v', src: 'https://cdn.meeshy.me/v.m4a', durationSeconds: 9 });
    expect(thread.signals().scrollButtonUnreadCall).toBeNull();

    const missed = { ...messageOf('m-4', 'u-pair'), metadata: { kind: 'call', callType: 'video', outcome: 'missed' } } as unknown as Message;
    thread.render([...base, voice, missed]);
    thread.frames(30);
    expect(thread.signals().scrollButtonUnreadCall).toEqual({ media: 'video', tone: 'error' });
    expect(thread.signals().scrollButtonUnreadVoice).toBeNull();
  });
});
