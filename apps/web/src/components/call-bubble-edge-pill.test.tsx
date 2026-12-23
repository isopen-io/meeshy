import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callActions } from '@/lib/calls/call-actions';
import { BUBBLE_KEY } from '@/lib/calls/call-bubble';
import type { ActiveCall } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallBubble } from './call-bubble';

/** LA PILULE DE BORD, AU DOIGT ET AU CLAVIER (#24348) — `CallBubbleView` d'iOS morphe la vignette en `CallEdgePillView`. */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let roots: { readonly root: Root; readonly host: HTMLElement }[] = [];
let cues: HapticCue[] = [];

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCallControlsCatalog('fr');
});

afterEach(() => {
  roots.forEach(({ root, host }) => {
    act(() => root.unmount());
    host.remove();
  });
  roots = [];
  cues = [];
  installHapticsDriver(null);
  localStorage.removeItem(BUBBLE_KEY);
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
  connectedAt: Date.now() - 88_000,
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

function mount(input: ActiveCall = call, held = false) {
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });
  const render = (next: ActiveCall, holding = held) => act(() => root.render(<CallBubble call={next} held={holding} />));
  render(input);
  const body = () => host.querySelector<HTMLButtonElement>('[data-call-bubble-body]') as HTMLButtonElement;
  const form = () => host.querySelector<HTMLElement>('[data-call-bubble]') as HTMLElement;
  const pointer = (type: string, x: number, y: number) => act(() => void body().dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x, clientY: y, button: 0 })));
  const drag = (dx: number, dy = 0) => {
    pointer('pointerdown', 500, 300);
    pointer('pointermove', 500 + dx, 300 + dy);
    pointer('pointerup', 500 + dx, 300 + dy);
  };
  /* Posé : le doigt s'arrête avant de lâcher, le geste ne « jette » rien. */
  const settle = async (dx: number, dy = 0) => {
    pointer('pointerdown', 500, 300);
    pointer('pointermove', 500 + dx, 300 + dy);
    await new Promise((resolve) => setTimeout(resolve, 120));
    pointer('pointerup', 500 + dx, 300 + dy);
  };
  const press = (key: string) => act(() => void body().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key })));
  return { host, render, body, form, pointer, drag, settle, press };
}

describe('la vignette poussée contre un bord devient la pilule', () => {
  test('poussée au-delà du bord droit : un seul élément, collé au bord, le réseau et la durée, et un retour senti', () => {
    const { host, form, body, drag } = mount();
    drag(80);
    expect(form().getAttribute('data-call-edge-pill')).toBe('right');
    expect(form().style.width).toBe('104px');
    expect(form().style.height).toBe('36px');
    expect(host.querySelector('[data-call-edge-clock]')?.textContent).toBe('1:28');
    expect(host.querySelector('[data-call-signal]')?.getAttribute('data-call-signal')).toBe('good');
    expect(cues).toEqual(['success']);
    const described = (body().getAttribute('aria-describedby') ?? '').split(' ').map((id) => host.ownerDocument.getElementById(id)?.textContent ?? '');
    expect(described.join(' ')).toContain('Connexion bonne, 1:28');
    expect(body().getAttribute('aria-label')).toBe('Revenir à l’appel');
  });

  test('sous le doigt, la forme est à mi-chemin ; lâchée sans forcer, la vignette reste', async () => {
    const { form, pointer } = mount();
    pointer('pointerdown', 500, 300);
    pointer('pointermove', 526, 300);
    expect(form().getAttribute('data-call-edge-morph')).not.toBeNull();
    expect(form().getAttribute('data-call-edge-pill')).toBeNull();
    pointer('pointermove', 514, 300);
    await new Promise((resolve) => setTimeout(resolve, 120));
    pointer('pointerup', 514, 300);
    expect(form().getAttribute('data-call-edge-pill')).toBeNull();
    expect(form().style.width).toBe('136px');
  });

  test('un jet franc vers le bord suffit, sans le forcer', () => {
    const { form, pointer } = mount();
    pointer('pointerdown', 500, 300);
    pointer('pointermove', 514, 300);
    pointer('pointerup', 514, 300);
    expect(form().getAttribute('data-call-edge-pill')).toBe('right');
  });

  test('une coupure du lien se lit sur la pilule', () => {
    const { host, render, drag } = mount();
    drag(80);
    render({ ...call, phase: { kind: 'reconnecting' } });
    expect(host.querySelector('[data-call-signal]')?.getAttribute('data-call-signal')).toBe('lost');
  });

  test('tirée hors du bord de 72, elle redevient la vignette ; glissée le long, elle reste', async () => {
    const { form, drag, settle } = mount();
    drag(80);
    await settle(-10, 90);
    expect(form().getAttribute('data-call-edge-pill')).toBe('right');
    await settle(-90);
    expect(form().getAttribute('data-call-edge-pill')).toBeNull();
    expect(form().style.width).toBe('136px');
    expect(cues).toEqual(['success', 'light']);
  });

  test('toucher la pilule rouvre l’appel', () => {
    const original = callActions.expand;
    const expands: number[] = [];
    callActions.expand = () => void expands.push(1);
    try {
      const { body, drag } = mount();
      drag(80);
      act(() => body().click());
      act(() => body().click());
      expect(expands.length).toBeGreaterThan(0);
    } finally {
      callActions.expand = original;
    }
  });

  test('au clavier : vers son bord elle se range, haut et bas la font glisser, vers l’intérieur elle revient', () => {
    const { form, press } = mount();
    press('ArrowRight');
    expect(form().getAttribute('data-call-edge-pill')).toBe('right');
    const before = form().style.translate;
    press('ArrowDown');
    expect(form().style.translate).not.toBe(before);
    press('+');
    expect(form().style.width).toBe('104px');
    press('ArrowLeft');
    expect(form().getAttribute('data-call-edge-pill')).toBeNull();
  });

  test('au clavier, haut et bas la font GLISSER le long du bord, comme le doigt : elle ne saute pas', () => {
    const { form, press } = mount();
    press('ArrowRight');
    const moves: Keyframe[][] = [];
    form().animate = (keyframes) => {
      moves.push(Array.isArray(keyframes) ? keyframes : []);
      return new Animation();
    };
    press('ArrowDown');
    expect(moves.length).toBe(1);
  });

  test('rangée au clavier, un seul toucher la rouvre', () => {
    const original = callActions.expand;
    const expands: number[] = [];
    callActions.expand = () => void expands.push(1);
    try {
      const { body, press } = mount();
      press('ArrowRight');
      act(() => body().click());
      expect(expands).toEqual([1]);
    } finally {
      callActions.expand = original;
    }
  });

  test('rouverte puis réduite de nouveau, c’est la vignette', () => {
    const { form, render, press } = mount();
    press('ArrowRight');
    render(call, true);
    render(call, false);
    expect(form().getAttribute('data-call-edge-pill')).toBeNull();
  });

  test('l’appel finit sur la pilule : la fin est dite, la face s’efface', () => {
    const { host, render, press } = mount();
    press('ArrowRight');
    render({ ...call, phase: { kind: 'ended', reason: 'remote', detail: null }, endedDurationSec: 88 });
    expect(host.querySelector('[data-call-bubble-farewell]')).not.toBeNull();
    expect(host.querySelector('[data-call-edge-face]')).toBeNull();
  });
});
