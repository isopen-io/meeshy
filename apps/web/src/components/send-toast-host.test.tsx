import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from 'bun:test';

import { loadSendSheetCatalog } from '@/lib/i18n-send-sheet-catalog';
import type { QueuedSend, SendQueue } from '@/lib/send/send-queue';
import type { SendRun, SendRunState, TargetStatus } from '@/lib/send/send-sheet-run';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FEEDBACK_PILL_ACTION_MS, clearFeedbackPill } from '@/lib/view/feedback-pill';

import { SendToastHost } from './send-toast-host';

/**
 * LE TOAST D'ENVOI TIENT TANT QU'ON LE TIENT (#21151). Il partait sans
 * condition, même le focus posé sur « Réessayer » : le survol ou le focus le
 * retiennent, et son temps repart de zéro quand on le lâche. Sa région
 * d'annonce existe AVANT le premier message, sans quoi un lecteur d'écran ne
 * l'entend pas naître.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/chats' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadSendSheetCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const settled = async (): Promise<void> => undefined;

const doneRun = (status: TargetStatus): SendRun => {
  const state: SendRunState = { phase: 'done', order: ['a'], statuses: { a: status }, withdrawn: [], arrived: [] };
  return {
    getState: () => state,
    subscribe: () => () => undefined,
    start: settled,
    retry: settled,
    retryFailed: settled,
    withdraw: () => false,
    sentPart: () => null,
    snapshot: () => ({ statuses: state.statuses, completed: {}, clientIds: {}, conversations: {}, uploads: {}, media: {} }),
  };
};

const failedJob = (id: string): QueuedSend => ({
  id,
  viewerId: 'me',
  labels: { a: 'Ana' },
  entries: [],
  payload: { kind: 'text', text: '' },
  run: doneRun({ state: 'failed', failure: { kind: 'network' } }),
});

const sentJob = (id: string): QueuedSend => ({
  id,
  viewerId: 'me',
  labels: { a: 'Ana' },
  entries: [],
  payload: { kind: 'text', text: '' },
  run: doneRun({ state: 'sent', conversationId: 'c1' }),
});

function fakeQueue(initial: readonly QueuedSend[]): SendQueue & { readonly add: (job: QueuedSend) => void } {
  const jobs: QueuedSend[] = [...initial];
  const listeners = new Set<() => void>();
  return {
    jobs: () => jobs,
    unattended: () => [],
    attend: () => () => undefined,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    submit: () => {
      throw new Error('aucun envoi dans ce témoin');
    },
    resume: settled,
    flush: settled,
    forget: settled,
    add: (job) => {
      jobs.push(job);
      listeners.forEach((listener) => listener());
    },
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function mount(queue: SendQueue): Promise<void> {
  jest.useFakeTimers();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<SendToastHost queue={queue} />);
  });
  await act(async () => undefined);
}

const card = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-feedback-pill]');
const showing = (): boolean => card() !== null && !card()!.hasAttribute('data-leaving');
/* Ce qu'un navigateur émet quand la souris entre sur la carte, ou la quitte vers la page : React (témoins) délègue
   par `mouseover`/`mouseout`, Preact (application) écoute `mouseenter`/`mouseleave`. */
const pointerOver = (inside: boolean): void => {
  const target = card();
  if (target === null) return;
  const init = { bubbles: true, relatedTarget: document.body };
  target.dispatchEvent(new window.MouseEvent(inside ? 'mouseover' : 'mouseout', init));
  target.dispatchEvent(new window.MouseEvent(inside ? 'mouseenter' : 'mouseleave', { relatedTarget: document.body }));
};
const advance = (ms: number): void => act(() => void jest.advanceTimersByTime(ms));

afterEach(() => {
  act(() => clearFeedbackPill());
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  jest.useRealTimers();
});

describe('le toast d’envoi tient tant qu’on le tient (#21151)', () => {
  test('sans focus ni survol, il part à FEEDBACK_PILL_ACTION_MS', async () => {
    await mount(fakeQueue([sentJob('j1')]));
    expect(showing()).toBe(true);
    advance(FEEDBACK_PILL_ACTION_MS - 10);
    expect(showing()).toBe(true);
    advance(20);
    expect(showing()).toBe(false);
  });

  test('le focus sur « Ouvrir » le retient, puis il part FEEDBACK_PILL_ACTION_MS après le blur', async () => {
    await mount(fakeQueue([sentJob('j1')]));
    const open = document.querySelector<HTMLButtonElement>('[data-feedback-pill-action]');
    act(() => open?.focus());
    advance(FEEDBACK_PILL_ACTION_MS * 3);
    expect(showing()).toBe(true);

    act(() => open?.blur());
    advance(FEEDBACK_PILL_ACTION_MS - 10);
    expect(showing()).toBe(true);
    advance(20);
    expect(showing()).toBe(false);
  });

  test('le survol le retient de même', async () => {
    await mount(fakeQueue([failedJob('j1')]));
    act(() => pointerOver(true));
    advance(FEEDBACK_PILL_ACTION_MS * 3);
    expect(showing()).toBe(true);

    act(() => pointerOver(false));
    advance(FEEDBACK_PILL_ACTION_MS - 10);
    expect(showing()).toBe(true);
    advance(20);
    expect(showing()).toBe(false);
  });

  test('fermé par « Réessayer » sous le focus, le toast suivant repart à l’heure', async () => {
    const queue = fakeQueue([failedJob('j1')]);
    await mount(queue);
    const retry = document.querySelector<HTMLButtonElement>('[data-feedback-pill-action]');
    act(() => retry?.focus());
    act(() => retry?.click());
    advance(1000);

    queue.add(sentJob('j2'));
    await act(async () => undefined);
    expect(showing()).toBe(true);
    advance(FEEDBACK_PILL_ACTION_MS + 10);
    expect(showing()).toBe(false);
  });

  test('la région d’annonce existe avant le premier toast', async () => {
    await mount(fakeQueue([]));
    const region = document.querySelector('[role="status"]');
    expect(region).not.toBeNull();
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(card()).toBeNull();
  });
});
