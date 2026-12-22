import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { useStore } from 'zustand/react';

import { callActions } from '@/lib/calls/call-actions';
import { callStore, type ActiveCall, type WaitingCall } from '@/lib/calls/call-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallOverlaySlot, CallPeerAudioSlot, retryableView } from './call-layer';
import { CallPeerAudio } from './call-peer-audio';

/**
 * L'ÉCRAN D'APPEL DONT LE CHUNK NE VIENT PAS (#25499) — le moteur vit (sonnerie, micro d'un appel sortant) : la coquille
 * garde Refuser / Raccrocher, et l'appel suivant retente le chargement au lieu de relire le rejet.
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

type Pressed = 'decline' | 'hangup' | 'declineWaiting';

/** Remplace les actions touchées par des compteurs ; `restore` les rend. */
const recordingActions = () => {
  const names: Pressed[] = ['decline', 'hangup', 'declineWaiting'];
  const originals = names.map((name) => callActions[name]);
  const counts: Record<Pressed, number> = { decline: 0, hangup: 0, declineWaiting: 0 };
  for (const name of names) callActions[name] = () => void (counts[name] += 1);
  return {
    counts: () => [counts.decline, counts.hangup, counts.declineWaiting],
    restore: () => names.forEach((name, index) => (callActions[name] = originals[index] as () => void)),
  };
};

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

  test("un chunk ni résolu ni rejeté : au bout de lateAfterMs le secours est dans le DOM, et il se retire quand l'écran paraît", () =>
    silencingChunkErrors(async () => {
      let arrive: (module: { default: typeof Screen }) => void = () => {};
      const overlay = retryableView(() => new Promise((resolve) => (arrive = resolve)));
      callStore.setState({ call: callIn('outgoing'), waiting: null });
      const slot = await mounted(<CallOverlaySlot overlay={overlay} lateAfterMs={5} />);
      expect(slot.rescue()?.getAttribute('aria-label')).toBe('Raccrocher');
      expect(slot.screen()).toBeNull();
      await act(async () => {
        arrive({ default: Screen });
      });
      await settle();
      expect(slot.screen()).not.toBeNull();
      expect(slot.rescue()).toBeNull();
      await slot.unmount();
    }));

  test("un chunk qui arrive avant lateAfterMs ne montre jamais le secours", () =>
    silencingChunkErrors(async () => {
      callStore.setState({ call: callIn('outgoing'), waiting: null });
      const slot = await mounted(<CallOverlaySlot overlay={retryableView(() => Promise.resolve({ default: Screen }))} lateAfterMs={500} />);
      expect(slot.screen()).not.toBeNull();
      expect(slot.rescue()).toBeNull();
      await slot.unmount();
    }));

  test("rejet puis succès dans le MÊME appel : le secours tient, puis l'écran paraît sans raccrocher", () =>
    silencingChunkErrors(async () => {
      const attempts: string[] = [];
      const overlay = retryableView(() => {
        attempts.push('import');
        return attempts.length === 1 ? Promise.reject(new Error('chunk indisponible')) : Promise.resolve({ default: Screen });
      });
      const actions = recordingActions();
      callStore.setState({ call: callIn('outgoing'), waiting: null });
      const slot = await mounted(<CallOverlaySlot overlay={overlay} retryMs={80} />);
      expect(slot.rescue()).not.toBeNull();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
      });
      expect(attempts).toEqual(['import', 'import']);
      expect(slot.screen()).not.toBeNull();
      expect(slot.rescue()).toBeNull();
      expect(actions.counts()).toEqual([0, 0, 0]);
      actions.restore();
      await slot.unmount();
    }));

  test('toucher le secours : refuse une sonnerie, raccroche un appel vivant, refuse un appel en attente', () =>
    silencingChunkErrors(async () => {
      const actions = recordingActions();
      const press = async (slot: Awaited<ReturnType<typeof mounted>>) => {
        await act(async () => {
          (slot.rescue() as HTMLButtonElement).click();
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
      };
      callStore.setState({ call: callIn('incoming'), waiting: null });
      const slot = await mounted(<CallOverlaySlot overlay={failing()} retryMs={100000} />);
      await press(slot);
      expect(actions.counts()).toEqual([1, 0, 0]);
      await act(async () => {
        callStore.setState({ call: callIn('connected') });
      });
      await press(slot);
      expect(actions.counts()).toEqual([1, 1, 0]);
      await act(async () => {
        callStore.setState({ call: null, waiting: waitingCall });
      });
      await press(slot);
      expect(actions.counts()).toEqual([1, 1, 1]);
      actions.restore();
      await slot.unmount();
    }));

  test("le retour du réseau retente aussitôt, sans attendre l'intervalle", () =>
    silencingChunkErrors(async () => {
      const attempts: string[] = [];
      const overlay = retryableView(() => {
        attempts.push('import');
        return attempts.length === 1 ? Promise.reject(new Error('chunk indisponible')) : Promise.resolve({ default: Screen });
      });
      callStore.setState({ call: callIn('outgoing'), waiting: null });
      const slot = await mounted(<CallOverlaySlot overlay={overlay} retryMs={100000} />);
      expect(slot.rescue()).not.toBeNull();
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      await settle();
      expect(attempts).toEqual(['import', 'import']);
      expect(slot.screen()).not.toBeNull();
      expect(slot.rescue()).toBeNull();
      await slot.unmount();
    }));

  test("un écran déjà peint qui tombe en cours d'appel rend le secours : un micro ouvert garde son bouton", () =>
    silencingChunkErrors(async () => {
      const Fragile = () => {
        const phase = useStore(callStore, (state) => state.call?.phase.kind);
        if (phase === 'connected') throw new Error('écran cassé');
        return <Screen />;
      };
      callStore.setState({ call: callIn('outgoing'), waiting: null });
      const slot = await mounted(<CallOverlaySlot overlay={retryableView(() => Promise.resolve({ default: Fragile }))} retryMs={100000} />);
      expect(slot.screen()).not.toBeNull();
      expect(slot.rescue()).toBeNull();
      await act(async () => {
        callStore.setState({ call: callIn('connected') });
      });
      await settle();
      expect(slot.rescue()?.getAttribute('aria-label')).toBe('Raccrocher');
      await slot.unmount();
    }));
});

describe("le son des pairs ne dépend pas de l'écran d'appel (#25559)", () => {
  test('la couche rend un <audio> par flux distant, et les retire quand l’appel finit', () =>
    silencingChunkErrors(async () => {
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      callStore.setState({ call: { ...callIn('connected'), remoteStreams: { a: new MediaStream(), b: new MediaStream() } }, waiting: null });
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
    }));

  test("son chunk rejeté se retente pendant l'appel : l'autre redevient audible sans raccrocher", () =>
    silencingChunkErrors(async () => {
      const attempts: string[] = [];
      const Peers = () => <audio data-call-audio="" />;
      const audio = retryableView(() => {
        attempts.push('import');
        return attempts.length === 1 ? Promise.reject(new Error('chunk indisponible')) : Promise.resolve({ default: Peers });
      });
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      await act(async () => {
        root.render(<CallPeerAudioSlot view={audio} retryMs={60} />);
      });
      await settle();
      expect(host.querySelector('audio')).toBeNull();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
      });
      expect(attempts).toEqual(['import', 'import']);
      expect(host.querySelector('audio[data-call-audio]')).not.toBeNull();
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }));
});
