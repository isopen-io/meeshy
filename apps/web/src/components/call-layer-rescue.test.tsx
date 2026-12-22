import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { callStore, type ActiveCall, type WaitingCall } from '@/lib/calls/call-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallOverlaySlot, retryableView } from './call-layer';

/**
 * L'ÉCRAN D'APPEL DONT LE CHUNK NE VIENT PAS (#25499) — le moteur vit (sonnerie, micro d'un appel sortant) : la coquille
 * garde Refuser / Raccrocher, et l'appel suivant retente le chargement au lieu de relire le rejet.
 */

const appelsAvant = callStore.getState();

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  callStore.setState({ call: appelsAvant.call, waiting: appelsAvant.waiting });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const callIn = (phase: ActiveCall['phase']['kind']): ActiveCall =>
  ({
    callId: 'call-rescue',
    conversationId: 'c-1',
    media: 'audio',
    direction: phase === 'incoming' ? 'incoming' : 'outgoing',
    isGroup: false,
    title: 'Famille',
    avatar: null,
    callerName: null,
    phase: { kind: phase },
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
  }) as unknown as ActiveCall;

const waitingCall = { callId: 'call-waiting', conversationId: 'c-2', media: 'audio', title: 'Amina', callerName: 'Amina', callerAvatar: null, isGroup: false } as unknown as WaitingCall;

const Screen = () => <p data-overlay-screen="">écran</p>;

const failing = () => retryableView(() => Promise.reject(new Error('chunk indisponible')));

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

const mounted = async (node: ReactElement) => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  await settle();
  return {
    rescue: () => host.querySelector('[data-call-rescue]'),
    screen: () => host.querySelector('[data-overlay-screen]'),
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    },
  };
};

const silencingChunkErrors = async (run: () => Promise<void>) => {
  const original = console.error;
  console.error = () => {};
  try {
    await run();
  } finally {
    console.error = original;
    callStore.setState({ call: null, waiting: null });
  }
};

describe("l'écran d'appel dont le chunk ne vient pas (#25499)", () => {
  test('une sonnerie entrante garde « Refuser » ; sortant, établi ou fini, l’appel garde « Raccrocher »', () =>
    silencingChunkErrors(async () => {
      callStore.setState({ call: callIn('incoming'), waiting: null });
      const slot = await mounted(<CallOverlaySlot overlay={failing()} />);
      expect(slot.rescue()?.getAttribute('aria-label')).toBe('Refuser');
      for (const phase of ['outgoing', 'connected', 'ended'] as const) {
        await act(async () => {
          callStore.setState({ call: callIn(phase) });
        });
        expect(slot.rescue()?.getAttribute('aria-label')).toBe('Raccrocher');
      }
      await slot.unmount();
    }));

  test('un appel en attente seul garde « Refuser », et le secours se retire avec lui', () =>
    silencingChunkErrors(async () => {
      callStore.setState({ call: null, waiting: waitingCall });
      const slot = await mounted(<CallOverlaySlot overlay={failing()} />);
      expect(slot.rescue()?.getAttribute('aria-label')).toBe('Refuser');
      await act(async () => {
        callStore.setState({ waiting: null });
      });
      expect(slot.rescue()).toBeNull();
      await slot.unmount();
    }));

  test("rejet puis succès : l'appel suivant rejoue l'import() et l'écran paraît", () =>
    silencingChunkErrors(async () => {
      const attempts: string[] = [];
      const overlay = retryableView(() => {
        attempts.push('import');
        return attempts.length === 1 ? Promise.reject(new Error('chunk indisponible')) : Promise.resolve({ default: Screen });
      });
      callStore.setState({ call: callIn('incoming'), waiting: null });
      const first = await mounted(<CallOverlaySlot overlay={overlay} />);
      expect(first.rescue()?.getAttribute('aria-label')).toBe('Refuser');
      await first.unmount();

      const next = await mounted(<CallOverlaySlot overlay={overlay} />);
      expect(attempts).toEqual(['import', 'import']);
      expect(next.rescue()).toBeNull();
      expect(next.screen()).not.toBeNull();
      await next.unmount();
    }));
});
