import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { ReactElement } from 'react';

import type { CallRecord } from '@/lib/api/calls';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallRow, CallsClearAll, CallsEraseFailed } from './calls-parts';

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

const mounted: { readonly root: Root; readonly el: HTMLElement }[] = [];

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

function mount(node: ReactElement): HTMLElement {
  const el = document.createElement('ul');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  act(() => root.render(node));
  return el;
}

const record: CallRecord = {
  callId: 'call-amina',
  conversationId: 'c-amina',
  conversationType: 'direct',
  conversationTitle: null,
  conversationAvatar: null,
  direction: 'incoming',
  isVideo: false,
  startedAt: '2026-09-13T09:00:00.000Z',
  durationSec: 185,
  bytes: null,
  peer: { userId: 'u-amina', username: 'amina', displayName: 'Amina Diallo', avatar: null },
  reactionCounts: {},
  participants: [],
};

describe('le journal répond à chaque geste', () => {
  test('la corbeille d’une ligne répond d’un haptique franc, puis la ligne quitte le journal', async () => {
    const cues = listenCues();
    const hidden: string[] = [];
    const el = mount(<CallRow language="fr" record={record} now={new Date('2026-09-13T12:00:00.000Z')} onHide={(id) => hidden.push(id)} />);
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-call-hide]')?.click();
    });
    expect(cues).toEqual(['medium']);
    await act(async () => {
      for (let waited = 0; hidden.length === 0 && waited < 2000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(hidden).toEqual(['call-amina']);
  });

  test('« Tout effacer » entre en montée', () => {
    const el = mount(<CallsClearAll language="fr" confirming={false} onAsk={() => undefined} onConfirm={() => undefined} onCancel={() => undefined} />);
    expect(el.querySelector('li')?.className).toContain('call-rise-in');
  });

  test('le ✕ du bandeau d’échec le retire', () => {
    const dismissed: true[] = [];
    const el = mount(<CallsEraseFailed language="fr" onDismiss={() => dismissed.push(true)} />);
    act(() => el.querySelector<HTMLButtonElement>('[data-calls-erase-dismiss]')?.click());
    expect(dismissed).toEqual([true]);
  });
});
