import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import * as exportJobs from '@/lib/export/scene/scene-export-jobs';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadSceneExportCatalog } from '@/lib/i18n-scene-export-catalog';
import { loadSendSheetCatalog } from '@/lib/i18n-send-sheet-catalog';
import type { QueuedSend, SendQueue } from '@/lib/send/send-queue';
import type { SendRun, SendRunState } from '@/lib/send/send-sheet-run';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubPrototype, type RendrePrototype } from '@/test-support/prototype-patch';

import { CallFeedbackCard } from './call-feedback-card';
import { SceneExportTray } from './scene-export-tray';
import { SEND_TRAY_DELAY_MS, SendProgressTray } from './send-progress-tray';

/** CE QUI SE POSE EN BAS NE SE RECOUVRE PAS (#26814) — un envoi et un export en cours se lisent et se touchent ensemble. */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const ROW = 54;
const GAP = 8;
const mounter = createActMounter();
let rendre: RendrePrototype = () => undefined;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/chats' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadSendSheetCatalog('fr'), loadSceneExportCatalog('fr'), loadInterfaceCatalog('fr')]);
  rendre = stubPrototype(window.HTMLElement.prototype, 'getBoundingClientRect', function (this: HTMLElement) {
    const rows = this.childElementCount;
    return new window.DOMRect(0, 0, 390, rows === 0 ? 0 : rows * ROW + (rows - 1) * GAP);
  });
});

afterAll(async () => {
  rendre();
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  act(() => exportJobs.getSnapshot().jobs.forEach((job) => exportJobs.cancel(job.key)));
  mounter.unmountAll();
});

const sendingState: SendRunState = { phase: 'running', order: ['a'], statuses: {}, withdrawn: [], arrived: [] };
const settled = async (): Promise<void> => undefined;
const run: SendRun = {
  getState: () => sendingState,
  subscribe: () => () => undefined,
  start: settled,
  retry: settled,
  retryFailed: settled,
  withdraw: () => false,
  sentPart: () => null,
  snapshot: () => ({ statuses: {}, completed: {}, clientIds: {}, conversations: {}, uploads: {}, media: {} }),
};

const send = (id: string): QueuedSend => ({ id, viewerId: 'me', labels: {}, entries: [], payload: { kind: 'text', text: '' }, run });

function queueOf(ids: readonly string[]) {
  const listeners = new Set<() => void>();
  const held = { sends: ids.map(send) };
  const queue: SendQueue = {
    jobs: () => held.sends,
    unattended: () => held.sends,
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
  };
  const keep = (next: readonly string[]) =>
    act(() => {
      held.sends = next.map(send);
      listeners.forEach((listener) => listener());
    });
  return { queue, keep };
}

/** La distance au bas de l'écran que le navigateur calculerait, encoche nulle. */
function bottomOf(element: HTMLElement | null): number {
  const written = element?.style.bottom ?? '';
  const said = written.replace(/var\((--[\w-]+), 0px\)/g, (_, name: string) => document.documentElement.style.getPropertyValue(name) || '0px').replace(/env\([^)]*\)/g, '0px');
  return [...said.matchAll(/(\d+(?:\.\d+)?)px/g)].reduce((sum, [, pixels]) => sum + Number(pixels), 0);
}

const spanOf = (element: HTMLElement | null) => {
  const from = bottomOf(element);
  return { from, to: from + (element?.getBoundingClientRect().height ?? 0) };
};

const sends = (host: ParentNode) => host.querySelector<HTMLElement>('[data-send-tray]');
const exports = (host: ParentNode) => host.querySelector<HTMLElement>('[data-scene-export-tray]');

async function bench(ids: readonly string[]) {
  const { queue, keep } = queueOf(ids);
  act(() => void exportJobs.start('post:p1'));
  const host = await mounter.mount(
    <>
      <SceneExportTray />
      <SendProgressTray queue={queue} />
      <CallFeedbackCard prompt={{ callId: 'call-1', title: 'Ana', media: 'audio' }} language="fr" onRate={() => undefined} onSkip={() => undefined} />
    </>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, SEND_TRAY_DELAY_MS + 40));
  });
  return { host, keep };
}

describe('les bandeaux du bas', () => {
  test('l’export se pose au-dessus des envois, quel que soit leur nombre', async () => {
    const { host, keep } = await bench(['s1', 's2']);
    expect(spanOf(sends(host))).toEqual({ from: 88, to: 88 + 2 * ROW + GAP });
    expect(spanOf(exports(host)).from).toBe(spanOf(sends(host)).to + GAP);
    keep(['s1', 's2', 's3']);
    await mounter.settle();
    expect(spanOf(exports(host)).from).toBe(spanOf(sends(host)).to + GAP);
  });

  test('les envois finis, l’export reprend sa place', async () => {
    const { host, keep } = await bench(['s1']);
    keep([]);
    await mounter.settle();
    expect(sends(host)).toBeNull();
    expect(spanOf(exports(host)).from).toBe(88);
  });

  test('la note d’après-appel ne couvre pas non plus l’envoi en cours', async () => {
    const { host } = await bench(['s1']);
    const card = host.querySelector<HTMLElement>('[data-call-feedback]')?.parentElement ?? null;
    expect(bottomOf(card)).toBe(spanOf(sends(host)).to + GAP);
  });
});
