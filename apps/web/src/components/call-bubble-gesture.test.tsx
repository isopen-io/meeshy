import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { callActions } from '@/lib/calls/call-actions';
import type { ActiveCall } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallBubble } from './call-bubble';

/**
 * LA BULLE RÉPOND QUAND ON LA POSE (#21935) — `CallBubbleView` d'iOS joue un
 * haptique léger au dépôt contre un bord comme au palier qu'un pincement
 * choisit : le geste qui finit se SENT, il ne se devine pas.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCallControlsCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const call: ActiveCall = {
  callId: 'call-1',
  conversationId: 'c-1',
  media: 'audio',
  direction: 'outgoing',
  isGroup: false,
  title: 'Amina Diallo',
  avatar: null,
  callerName: null,
  phase: { kind: 'connected' },
  connectedAt: 0,
  endedDurationSec: null,
  micMuted: false,
  cameraOn: false,
  facing: 'user',
  screenSharing: false,
  members: {},
  display: 'bubble',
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
};

const pointer = (type: string, pointerId: number, x: number, y: number) =>
  new PointerEvent(type, { bubbles: true, pointerId, clientX: x, clientY: y, button: 0 });

describe('la bulle répond quand on la pose', () => {
  test('un glissé lâché se pose contre son bord avec un haptique léger ; un pincement relâché aussi ; un toucher, non', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<CallBubble call={call} />));
    const bubble = host.querySelector<HTMLButtonElement>('button');
    if (bubble === null) throw new Error('aucune bulle');

    act(() => void bubble.dispatchEvent(pointer('pointerdown', 1, 100, 100)));
    act(() => void bubble.dispatchEvent(pointer('pointerup', 1, 100, 100)));
    expect(cues).toEqual([]);

    act(() => void bubble.dispatchEvent(pointer('pointerdown', 1, 100, 100)));
    act(() => void bubble.dispatchEvent(pointer('pointermove', 1, 20, 260)));
    /* Posé, pas jeté : un jet vers un bord ferait la pilule (#24348). */
    await new Promise((resolve) => setTimeout(resolve, 120));
    act(() => void bubble.dispatchEvent(pointer('pointerup', 1, 20, 260)));
    expect(cues).toEqual(['light']);

    act(() => void bubble.dispatchEvent(pointer('pointerdown', 1, 100, 100)));
    act(() => void bubble.dispatchEvent(pointer('pointerdown', 2, 160, 160)));
    act(() => void bubble.dispatchEvent(pointer('pointermove', 2, 220, 220)));
    act(() => void bubble.dispatchEvent(pointer('pointerup', 2, 220, 220)));
    expect(cues).toEqual(['light', 'light']);

    installHapticsDriver(null);
    act(() => root.unmount());
    host.remove();
  });
});

describe('l’icône de mon partage propose de l’arrêter (#24128)', () => {
  test('la toucher propose « Arrêter le partage » sans rouvrir l’appel ; « Arrêter » arrête le partage, une fois', () => {
    const original = callActions.toggleScreen;
    const originalExpand = callActions.expand;
    const stops: number[] = [];
    const expands: number[] = [];
    callActions.toggleScreen = () => void stops.push(1);
    callActions.expand = () => void expands.push(1);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<CallBubble call={{ ...call, screenSharing: true }} />));
      const share = host.querySelector<HTMLButtonElement>('[data-call-bubble-share]');
      if (share === null) throw new Error('aucune icône de partage');
      expect(host.querySelector('[data-call-bubble-stop-share]')).toBeNull();
      act(() => share.click());
      expect(share.getAttribute('aria-expanded')).toBe('true');
      const stop = host.querySelector<HTMLButtonElement>('[data-call-bubble-stop-share]');
      expect(stop?.getAttribute('aria-label')).toBe('Arrêter le partage d’écran');
      expect(stop?.className).toContain('min-h-11');
      expect(expands).toEqual([]);
      act(() => stop?.click());
      expect(stops).toEqual([1]);
      expect(expands).toEqual([]);
      expect(host.querySelector('[data-call-bubble-stop-share]')).toBeNull();
    } finally {
      callActions.toggleScreen = original;
      callActions.expand = originalExpand;
      act(() => root.unmount());
      host.remove();
    }
  });

  test('le partage fini, la proposition s’en va avec l’icône', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<CallBubble call={{ ...call, screenSharing: true }} />));
    act(() => host.querySelector<HTMLButtonElement>('[data-call-bubble-share]')?.click());
    act(() => root.render(<CallBubble call={{ ...call, screenSharing: false }} />));
    expect(host.querySelector('[data-call-bubble-share]')).toBeNull();
    expect(host.querySelector('[data-call-bubble-stop-share]')).toBeNull();
    act(() => root.render(<CallBubble call={{ ...call, screenSharing: true }} />));
    expect(host.querySelector('[data-call-bubble-stop-share]')).toBeNull();
    act(() => root.unmount());
    host.remove();
  });
});
