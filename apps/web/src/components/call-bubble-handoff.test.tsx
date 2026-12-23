import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { callStore, type ActiveCall } from '@/lib/calls/call-store';
import { loadPillMotion } from '@/lib/calls/use-pill-motion';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import CallStageLayer from './call-stage-layer';

/**
 * **ROUVRIR L'APPEL DEPUIS LA VIGNETTE, SANS TROU** (#24334, iOS #24322) — la vignette reste à sa place,
 * SOUS l'écran qui grandit depuis elle, jusqu'à ce qu'il se soit posé dessus.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const before = callStore.getState();

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
  await loadCallControlsCatalog('fr');
  await loadPillMotion();
  await Promise.all([import('./call-overlay'), import('./call-bubble'), import('./call-pip-window')]);
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => callStore.setState({ call: before.call }));
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const call = (overrides: Partial<ActiveCall> = {}): ActiveCall =>
  ({ callId: 'call-handoff', conversationId: 'c-1', media: 'audio', direction: 'outgoing', isGroup: false, title: 'Amina Diallo', avatar: null, callerName: null, initiatorId: null, invitedBy: null, phase: { kind: 'connected' }, connectedAt: 0, endedDurationSec: null, micMuted: false, cameraOn: false, facing: 'user', screenSharing: false, members: {}, display: 'bubble', localStream: null, remoteStreams: {}, captions: [], captionsMode: 'off', captionPeers: [], transcription: 'idle', quality: null, preview: null, previewed: false, ...overrides }) as ActiveCall;

type Played = { readonly element: Element; finish: () => void };

function recordAnimations() {
  const played: Played[] = [];
  const real = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value(this: Element) {
      let finish: () => void = () => undefined;
      const finished = new Promise<void>((resolve) => (finish = resolve));
      played.push({ element: this, finish });
      return { finished, cancel: () => undefined, effect: null };
    },
  });
  return { played, restore: () => (real === undefined ? Reflect.deleteProperty(HTMLElement.prototype, 'animate') : Object.defineProperty(HTMLElement.prototype, 'animate', real)) };
}

/** happy-dom n'a pas l'API popover : sans elle, la bulle retire l'attribut et rien ne se mesure. */
function withPopover() {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  const realMatches = HTMLElement.prototype.matches;
  proto['showPopover'] = () => undefined;
  proto['hidePopover'] = () => undefined;
  proto['matches'] = function (this: HTMLElement, selector: string) {
    return selector === ':popover-open' ? false : realMatches.call(this, selector);
  };
  return () => {
    delete proto['showPopover'];
    delete proto['hidePopover'];
    delete proto['matches'];
  };
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));
const show = async (next: ActiveCall | null) => {
  await act(async () => callStore.setState({ call: next }));
  await settle();
};
const bubble = () => document.body.querySelector<HTMLElement>('[data-call-bubble]');
const screen = () => document.body.querySelector<HTMLElement>('[data-call-screen]');

async function mounted(run: (motion: ReturnType<typeof recordAnimations>) => Promise<void>) {
  const restorePopover = withPopover();
  const motion = recordAnimations();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<CallStageLayer />));
    await show(call());
    await run(motion);
  } finally {
    await show(null);
    await act(async () => root.unmount());
    host.remove();
    motion.restore();
    restorePopover();
  }
}

describe('la vignette tient sa place jusqu’à ce que l’écran d’appel se pose sur elle (#24334)', () => {
  test('rouvert : la même vignette reste, sous l’écran qui grandit, muette et hors de la couche supérieure ; elle part à l’arrivée', () =>
    mounted(async (motion) => {
      const held = bubble();
      expect(held?.getAttribute('popover')).toBe('manual');
      await show(call({ display: 'full' }));
      expect(screen()).not.toBeNull();
      expect(bubble()).toBe(held);
      expect(held?.hasAttribute('popover')).toBe(false);
      expect(held?.hasAttribute('inert')).toBe(true);
      expect(held?.getAttribute('aria-hidden')).toBe('true');
      expect(held?.style.opacity).toBe('1');
      await act(async () => motion.played.filter((move) => move.element === screen()).forEach((move) => move.finish()));
      await settle();
      expect(bubble()).toBeNull();
      expect(screen()).not.toBeNull();
    }));

  test('replié de nouveau avant l’arrivée : la vignette redevient elle-même', () =>
    mounted(async () => {
      const held = bubble();
      await show(call({ display: 'full' }));
      await show(call());
      expect(bubble()).toBe(held);
      expect(held?.getAttribute('popover')).toBe('manual');
      expect(held?.hasAttribute('inert')).toBe(false);
    }));

  test('raccroché pendant le relais : la vignette ne reste pas', () =>
    mounted(async () => {
      await show(call({ display: 'full' }));
      await show(call({ display: 'full', phase: { kind: 'ended', reason: 'local', detail: null } }));
      expect(bubble()).toBeNull();
    }));
});
