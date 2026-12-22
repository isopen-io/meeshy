import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callStore } from '@/lib/calls/call-store';
import { baseCall } from '@/lib/calls/engine-session';
import type { PendingAttachment } from '@/lib/send/attachments';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useRecorder, type RecorderEngine } from './use-recorder';

/** **UN APPEL QUI COMMENCE ARRÊTE LE VOCAL EN COURS, EN GARDANT LA PRISE** (#25901, `RecorderCallGuard` iOS). */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  callStore.setState({ call: null });
});

const engine = (): RecorderEngine => ({
  requestStream: async () => ({ ok: true, stream: {} as MediaStream }),
  start: () => {},
  stop: async () => ({ blob: new Blob([new Uint8Array([1, 2, 3])]), mimeType: 'audio/webm' }),
  release: () => {},
});

type Recorder = ReturnType<typeof useRecorder>;

function mount(onCallTake: (attachment: PendingAttachment) => void) {
  const box: { recorder: Recorder | null } = { recorder: null };
  const clock = { ms: 0 };
  function Harness() {
    box.recorder = useRecorder({ engine: engine(), now: () => clock.ms, interval: () => () => {}, microphone: { hold: () => {}, release: () => {} }, onCallTake });
    return <div data-status={box.recorder.state.status} />;
  }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<Harness />));
  return {
    status: () => container?.querySelector('div')?.getAttribute('data-status'),
    clock,
    start: async () => {
      await act(async () => {
        box.recorder?.start();
        await Promise.resolve();
        await Promise.resolve();
      });
    },
  };
}

const call = (kind: 'incoming' | 'outgoing') => baseCall({ conversationId: 'c1', media: 'audio', title: 'Grace', avatar: null, isGroup: false }, kind, { kind });
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

describe('l’enregistreur et l’appel', () => {
  test('une sonnerie entrante arrête le vocal en cours et la prise est gardée', async () => {
    const kept: PendingAttachment[] = [];
    const take = mount((attachment) => kept.push(attachment));
    await take.start();
    take.clock.ms = 3000;
    expect(take.status()).toBe('recording');
    act(() => callStore.setState({ call: call('incoming') }));
    await settle();
    expect(take.status()).toBe('idle');
    expect(kept).toHaveLength(1);
    expect(kept[0]?.durationMs).toBe(3000);
  });

  test('un appel composé l’arrête aussi', async () => {
    const kept: PendingAttachment[] = [];
    const take = mount((attachment) => kept.push(attachment));
    await take.start();
    take.clock.ms = 2000;
    act(() => callStore.setState({ call: call('outgoing') }));
    await settle();
    expect(take.status()).toBe('idle');
    expect(kept).toHaveLength(1);
  });

  test('sans appel, rien ne s’arrête ; un appel déjà vivant qui change de phase n’arrête rien de neuf', async () => {
    const kept: PendingAttachment[] = [];
    const take = mount((attachment) => kept.push(attachment));
    await take.start();
    expect(take.status()).toBe('recording');
    expect(kept).toHaveLength(0);
  });

  test('une prise sous le seuil n’est pas gardée (arrêter annule)', async () => {
    const kept: PendingAttachment[] = [];
    const take = mount((attachment) => kept.push(attachment));
    await take.start();
    take.clock.ms = 100;
    act(() => callStore.setState({ call: call('incoming') }));
    await settle();
    expect(take.status()).toBe('idle');
    expect(kept).toHaveLength(0);
  });
});
