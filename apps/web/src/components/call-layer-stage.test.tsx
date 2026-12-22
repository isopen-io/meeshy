import { act, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { callEngineFailureStore } from '@/lib/calls/call-engine-failure-store';
import { callStore, type ActiveCall, type WaitingCall } from '@/lib/calls/call-store';
import { warmCallStage } from '@/lib/calls/call-stage-warm';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallLayer, retryableView } from './call-layer';

/**
 * L'ÉTAGE D'APPEL HORS DE LA PREMIÈRE PEINTURE (#25590) — la coquille ne porte plus
 * l'étage ; il se charge à la connexion du socket, si bien qu'un appel entrant
 * s'affiche AU PREMIER RENDU. Si son chunk ne vient pas, la coquille garde
 * « Refuser » (#25499).
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const callStateAvant = callStore.getState();
const engineFailureAvant = callEngineFailureStore.getState();

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {
    callStore.setState({ call: callStateAvant.call, waiting: callStateAvant.waiting, notice: callStateAvant.notice });
  });
  await act(async () => {
    callEngineFailureStore.setState({ retry: engineFailureAvant.retry });
  });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const incoming = { callId: 'call-entrant', conversationId: 'c-1', media: 'audio', direction: 'incoming', isGroup: false, title: 'Awa', avatar: null, callerName: 'Awa', initiatorId: null, invitedBy: null, phase: { kind: 'incoming' }, connectedAt: null, endedDurationSec: null, micMuted: false, cameraOn: false, facing: 'user', screenSharing: false, members: {}, display: 'full', localStream: null, remoteStreams: {}, captions: [], captionsMode: 'off', captionPeers: [], transcription: 'idle', quality: null, preview: null, previewed: false } as unknown as ActiveCall;

const waiting = { callId: 'call-attente', conversationId: 'c-2', media: 'audio', title: 'Amina', callerName: 'Amina', callerAvatar: null, isGroup: false } as unknown as WaitingCall;

const quietly = async (run: () => Promise<void>) => {
  const original = console.error;
  console.error = () => {};
  try {
    await run();
  } finally {
    await act(async () => {
      callStore.setState({ call: null, waiting: null, notice: null });
    });
    console.error = original;
  }
};

describe("l'étage d'appel (#25590)", () => {
  test('réveillé à la connexion du socket, il accueille un appel entrant au premier rendu', () =>
    quietly(async () => {
      await warmCallStage();
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      act(() => root.render(<CallLayer />));
      act(() => callStore.setState({ call: incoming }));
      expect(document.body.querySelector('[data-call-stage]')).not.toBeNull();
      await act(async () => root.unmount());
      host.remove();
    }));

  test('si son chunk ne vient pas, la coquille garde « Refuser » au-dessus de tout', () =>
    quietly(async () => {
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      const stage = retryableView(() => Promise.reject(new Error('chunk indisponible')));
      await act(async () => root.render(<CallLayer stage={stage} />));
      await act(async () => callStore.setState({ call: incoming }));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(document.body.querySelector('[data-call-rescue]')?.getAttribute('aria-label')).toBe('Refuser');
      await act(async () => root.unmount());
      host.remove();
    }));

  test("chargé à froid, l'étage n'est pas remonté quand la coquille se repeint : le même <dialog> le porte jusqu'au bout", () =>
    quietly(async () => {
      const Stage = () => <dialog open data-stage-under-test="" />;
      const stage = retryableView(() => Promise.resolve({ default: Stage }));
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      await act(async () => root.render(<CallLayer stage={stage} />));
      await act(async () => callStore.setState({ waiting }));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      const first = document.body.querySelector('[data-stage-under-test]');
      expect(first).not.toBeNull();
      await act(async () => callStore.setState({ waiting: null, call: incoming }));
      expect(document.body.querySelector('[data-stage-under-test]')).toBe(first);
      await act(async () => root.unmount());
      host.remove();
    }));

  test("un étage qui tarde au-delà d'une seconde laisse « Refuser » au-dessus de tout, puis s'efface devant l'étage", () =>
    quietly(async () => {
      let arrive: (module: { readonly default: ComponentType }) => void = () => {};
      const Stage = () => <dialog open data-stage-under-test="" />;
      const stage = retryableView(() => new Promise<{ readonly default: ComponentType }>((resolve) => (arrive = resolve)));
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      await act(async () => root.render(<CallLayer stage={stage} />));
      await act(async () => callStore.setState({ call: incoming }));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1100));
      });
      expect(document.body.querySelector('[data-call-stage-rescue] [data-call-rescue]')?.getAttribute('aria-label')).toBe('Refuser');
      await act(async () => {
        arrive({ default: Stage });
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(document.body.querySelector('[data-stage-under-test]')).not.toBeNull();
      expect(document.body.querySelector('[data-call-rescue]')).toBeNull();
      await act(async () => root.unmount());
      host.remove();
    }));
});

describe('« L’appel n’a pas pu démarrer » dans la couche d’appel (#25560)', () => {
  test('réveillé avec l’étage, le toast paraît au premier rendu, même si le réseau vient de tomber', () =>
    quietly(async () => {
      await warmCallStage();
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      act(() => root.render(<CallLayer />));
      act(() => callEngineFailureStore.setState({ retry: () => undefined }));
      expect(document.body.querySelector('[data-call-engine-failure]')).not.toBeNull();
      await act(async () => {
        callEngineFailureStore.setState({ retry: null });
        root.unmount();
      });
      host.remove();
    }));

  test('son chunk raté une fois ne le condamne pas : il se retente et le toast paraît', () =>
    quietly(async () => {
      let attempts = 0;
      const Failure = () => <p data-failure-under-test="" />;
      const engineFailure = retryableView(() => (++attempts === 1 ? Promise.reject(new Error('chunk indisponible')) : Promise.resolve({ default: Failure })));
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      await act(async () => root.render(<CallLayer engineFailure={engineFailure} />));
      await act(async () => callEngineFailureStore.setState({ retry: () => undefined }));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 3100));
      });
      expect(attempts).toBe(2);
      expect(document.body.querySelector('[data-failure-under-test]')).not.toBeNull();
      await act(async () => {
        callEngineFailureStore.setState({ retry: null });
        root.unmount();
      });
      host.remove();
    }));
});
