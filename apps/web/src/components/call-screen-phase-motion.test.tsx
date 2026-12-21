import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { ActiveCall, CallMember } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadPillMotion } from '@/lib/calls/use-pill-motion';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallScreen, loadColdCallViews } from './call-screen';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const member = (userId: string, name: string): CallMember => ({ userId, name, avatar: null, micMuted: false, cameraOn: false, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected' });

const call = (phase: ActiveCall['phase']): ActiveCall => ({
  callId: 'call-1',
  conversationId: 'c-1',
  media: 'audio',
  direction: 'incoming',
  isGroup: false,
  title: 'Awa',
  avatar: null,
  callerName: 'Awa',
  phase,
  connectedAt: phase.kind === 'connected' ? 0 : null,
  endedDurationSec: phase.kind === 'ended' ? 42 : null,
  micMuted: false,
  cameraOn: false,
  facing: 'user',
  screenSharing: false,
  members: { 'u-awa': member('u-awa', 'Awa') },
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
});

beforeAll(async () => {
  await loadPillMotion();
  await loadCallControlsCatalog('fr');
  await loadColdCallViews();
  renderToStaticMarkup(<CallScreen call={call({ kind: 'connected' })} canShare initiallyExpanded />);
  await import('./call-control-actions');
  await new Promise((resolve) => setTimeout(resolve, 0));
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const spyAnimate = () => {
  const runs: Element[] = [];
  const saved = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value(this: Element) {
      runs.push(this);
      return { finished: new Promise(() => undefined), cancel: () => undefined, effect: null };
    },
  });
  return {
    of: (selector: string) => runs.filter((target) => target.matches(selector)),
    restore: () => (saved === undefined ? Reflect.deleteProperty(HTMLElement.prototype, 'animate') : Object.defineProperty(HTMLElement.prototype, 'animate', saved)),
  };
};

const mount = (phase: ActiveCall['phase']) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const draw = (next: ActiveCall['phase']) => act(() => root.render(<CallScreen call={call(next)} canShare effectsSupport={{ color: false, blur: false }} wide={false} />));
  draw(phase);
  return {
    host,
    draw,
    done: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
};

describe('la bascule de la pilule à chaque phase de l’appel (#21935)', () => {
  test('Répondre fait monter la pilule des commandes au lieu de la faire surgir', async () => {
    const view = mount({ kind: 'incoming' });
    await act(async () => {});
    const spy = spyAnimate();
    view.draw({ kind: 'connected' });
    await act(async () => {});
    expect(spy.of('[data-call-controls]').length).toBeGreaterThan(0);
    spy.restore();
    view.done();
  });

  test('l’écran de fin glisse depuis le bas quand l’appel raccroche', async () => {
    const view = mount({ kind: 'connected' });
    await act(async () => {});
    const spy = spyAnimate();
    view.draw({ kind: 'ended', reason: 'remote', detail: null });
    await act(async () => {});
    expect(spy.of('[data-call-phase-controls]').length).toBeGreaterThan(0);
    spy.restore();
    view.done();
  });
});
