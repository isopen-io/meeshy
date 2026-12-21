import { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as bunTest from 'bun:test';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { callStore, type ActiveCall } from '@/lib/calls/call-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallLayer } from './call-layer';

const { mock } = bunTest as unknown as { readonly mock: { readonly module: (path: string, factory: () => unknown) => void } };

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const ringing = {
  callId: 'call-rescue',
  conversationId: 'c-1',
  media: 'audio',
  direction: 'incoming',
  isGroup: false,
  title: 'Famille',
  avatar: null,
  callerName: null,
  phase: { kind: 'incoming' },
  connectedAt: null,
  endedDurationSec: null,
  micMuted: false,
  cameraOn: false,
  facing: 'user',
  screenSharing: false,
  members: {},
  display: 'full',
  localStream: null,
  remoteStreams: {},
  captions: [],
  captionsMode: 'off',
  captionPeers: [],
  preview: null,
  previewed: false,
  transcription: 'idle',
  initiatorId: null,
  invitedBy: null,
  quality: null,
} as unknown as ActiveCall;

describe("l'écran d'appel dont le chunk ne vient pas (#25499)", () => {
  test('un import rejeté pendant une sonnerie entrante laisse un contrôle de refus dans le DOM, puis un appel suivant retente le chargement', async () => {
    const actual = { ...(await import('@/lib/i18n-call-controls-catalog')) };
    let attempts = 0;
    let broken = true;
    mock.module('@/lib/i18n-call-controls-catalog', () => ({
      ...actual,
      loadCallControlsCatalog: (language: Parameters<typeof actual.loadCallControlsCatalog>[0]) => {
        attempts += 1;
        return broken ? Promise.reject(new Error('chunk indisponible')) : actual.loadCallControlsCatalog(language);
      },
    }));
    const originalError = console.error;
    console.error = () => {};
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<CallLayer />);
      callStore.setState({ call: ringing });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const rescue = document.querySelector('[data-call-rescue]');
    expect(rescue?.getAttribute('aria-label')).toBe('Refuser');
    expect(attempts).toBe(1);

    await act(async () => {
      callStore.setState({ call: null });
    });
    expect(document.querySelector('[data-call-rescue]')).toBeNull();

    broken = false;
    await act(async () => {
      callStore.setState({ call: ringing });
    });
    for (let tick = 0; tick < 50 && document.querySelector('[data-call-incoming-decline]') === null; tick += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(attempts).toBe(2);
    expect(document.querySelector('[data-call-rescue]')).toBeNull();
    expect(document.querySelector('[data-call-incoming-decline]')).not.toBeNull();
    await act(async () => {
      callStore.setState({ call: null });
      root.unmount();
    });
    console.error = originalError;
  });
});
