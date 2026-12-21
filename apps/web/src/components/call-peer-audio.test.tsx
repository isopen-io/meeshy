import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, expect, test } from 'bun:test';

import { callStore, type ActiveCall } from '@/lib/calls/call-store';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallPeerAudio } from './call-peer-audio';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

test("le son des pairs joue par la couche, sans l'écran d'appel : un <audio> par flux distant (#25559)", async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const streams = { a: new MediaStream(), b: new MediaStream() };
  callStore.setState({ call: { remoteStreams: streams } as unknown as ActiveCall, waiting: null });
  await act(async () => {
    root.render(<CallPeerAudio />);
  });
  expect(host.querySelectorAll('audio[data-call-audio]').length).toBe(2);
  await act(async () => {
    callStore.setState({ call: null });
  });
  expect(host.querySelectorAll('audio').length).toBe(0);
  await act(async () => {
    root.unmount();
  });
  host.remove();
});
