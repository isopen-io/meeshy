import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { callStore, type ActiveCall } from '@/lib/calls/call-store';
import { warmCallStage } from '@/lib/calls/call-stage-warm';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallLayer, retryableView } from './call-layer';
import type { CallStageLayerProps } from './call-stage-layer';

/**
 * L'ÉTAGE D'APPEL HORS DE LA PREMIÈRE PEINTURE (#25590) — la coquille ne porte plus
 * l'étage ; il se charge à la connexion du socket, si bien qu'un appel entrant
 * s'affiche AU PREMIER RENDU. Si son chunk ne vient pas, la coquille garde
 * « Refuser » (#25499).
 */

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

const incoming = { callId: 'call-entrant', conversationId: 'c-1', media: 'audio', direction: 'incoming', isGroup: false, title: 'Awa', avatar: null, callerName: 'Awa', initiatorId: null, invitedBy: null, phase: { kind: 'incoming' }, connectedAt: null, endedDurationSec: null, micMuted: false, cameraOn: false, facing: 'user', screenSharing: false, members: {}, display: 'full', localStream: null, remoteStreams: {}, captions: [], captionsMode: 'off', captionPeers: [], transcription: 'idle', quality: null, preview: null, previewed: false } as unknown as ActiveCall;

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
      const stage = retryableView<CallStageLayerProps>(() => Promise.reject(new Error('chunk indisponible')));
      await act(async () => root.render(<CallLayer stage={stage} />));
      await act(async () => callStore.setState({ call: incoming }));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(document.body.querySelector('[data-call-rescue]')?.getAttribute('aria-label')).toBe('Refuser');
      await act(async () => root.unmount());
      host.remove();
    }));
});
