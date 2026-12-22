import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callPlaqueStore, clearPlaques, postPlaque } from '@/lib/calls/call-plaque-store';
import type { ActiveCall, CallMember } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadPillMotion } from '@/lib/calls/use-pill-motion';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallScreen } from './call-screen';

/**
 * #24219 — LA PLACE DE LA PLAQUE dans la pilule, celle de `CallView+Pill` d'iOS (#24192) : JUSTE au-dessus de
 * la rangée de base, sous les sous-titres ; et seulement quand la pilule porte sa rangée de base
 * (`text.hasBaseRow`) — la pilule rangée autour des sous-titres seuls ne la montre pas, et la file la garde pour
 * son retour.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const member = (userId: string, name: string): CallMember => ({ userId, name, avatar: null, micMuted: false, cameraOn: true, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected' });

const said = (n: number) => ({ id: `w-${n}`, speakerId: 'u-awa', speakerName: 'Awa', original: `Line ${n}`, translated: `Ligne ${n}`, pair: { from: 'en', to: 'fr' }, isFinal: true, at: n, mine: false });

const call = (overrides: Partial<ActiveCall> = {}): ActiveCall => ({
  callId: 'call-1',
  conversationId: 'c-1',
  media: 'video',
  direction: 'outgoing',
  isGroup: false,
  title: 'Awa',
  avatar: null,
  callerName: null,
  phase: { kind: 'connected' },
  connectedAt: 0,
  endedDurationSec: null,
  micMuted: false,
  cameraOn: true,
  facing: 'user',
  screenSharing: false,
  members: { 'u-awa': member('u-awa', 'Awa') },
  display: 'full',
  localStream: null,
  remoteStreams: {},
  captions: [said(1), said(2)],
  captionsMode: 'translated',
  captionPeers: [],
  preview: null,
  previewed: false,
  transcription: 'idle',
  initiatorId: null,
  invitedBy: null,
  quality: null,
  ...overrides,
});

beforeAll(async () => {
  await loadPillMotion();
  await loadCallControlsCatalog('fr');
  renderToStaticMarkup(<CallScreen call={call()} canShare />);
  await import('./call-captions-panel');
  await import('./call-plaque-row');
  await new Promise((resolve) => setTimeout(resolve, 0));
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  act(() => clearPlaques());
});

const mount = (overrides: Partial<ActiveCall> = {}) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<CallScreen call={call(overrides)} canShare effectsSupport={{ color: false, blur: false }} wide={false} />));
  const find = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)].find((node) => node.closest('[data-call-pill-ghost]') === null) ?? null;
  const settle = () => act(async () => {});
  const tapStage = () => act(() => find('[data-call-stage-surface]')?.click());
  const done = () => {
    act(() => root.unmount());
    host.remove();
  };
  return { find, settle, tapStage, done };
};

const follows = (later: Element | null, earlier: Element | null): boolean =>
  later !== null && earlier !== null && (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe('la place de la plaque dans la pilule (#24219, `CallView+Pill` d’iOS)', () => {
  test('juste au-dessus de la rangée de base, sous les sous-titres', async () => {
    const view = mount();
    await view.settle();
    await act(async () => postPlaque({ id: 'a', text: 'Nadia a coupé votre micro', what: { kind: 'announcement' } }));
    await view.settle();
    const plaque = view.find('[data-call-control-pill] [data-call-plaque="a"]');
    const captions = view.find('[data-call-control-pill] [data-call-captions-panel]');
    const baseRow = view.find('[data-call-more]')?.closest('[data-call-pill-rest]') ?? null;
    expect(plaque).not.toBeNull();
    expect(follows(plaque, captions)).toBe(true);
    expect(follows(baseRow, plaque)).toBe(true);
    view.done();
  });

  test('la pilule rangée autour des sous-titres seuls ne la montre pas ; la file la garde, la pilule revenue la rend', async () => {
    const view = mount();
    await view.settle();
    view.tapStage();
    await view.settle();
    expect(view.find('[data-call-control-pill]')?.hasAttribute('data-call-pill-stowed')).toBe(true);
    await act(async () => postPlaque({ id: 'r', text: 'Autoriser ?', what: { kind: 'request', accept: 'Autoriser', decline: 'Refuser' } }));
    await view.settle();
    expect(view.find('[data-call-plaque]')).toBeNull();
    expect(view.find('[data-call-plaque-status]')?.textContent).toBe('');
    expect(callPlaqueStore.getState().queue).toHaveLength(1);
    view.tapStage();
    await view.settle();
    expect(view.find('[data-call-control-pill] [data-call-plaque="r"]')).not.toBeNull();
    view.done();
  });
});
