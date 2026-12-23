import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callActions } from '@/lib/calls/call-actions';
import { BUBBLE_KEY } from '@/lib/calls/call-bubble';
import { visibleThreadStore, type ActiveCall } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallBubble } from './call-bubble';
import { CallPill, CallPillBar } from './call-floating-pill';

/**
 * **LA VIGNETTE ET LE BANDEAU SE CHANGENT L'UN EN L'AUTRE** (#24161, #24367) — au doigt, à force, et au clavier.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const original = { collapse: callActions.collapse, expand: callActions.expand, dock: callActions.dock };
const seen: string[] = [];

beforeAll(async () => {
  await loadCallControlsCatalog('fr');
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  callActions.collapse = () => void seen.push('collapse');
  callActions.expand = () => void seen.push('expand');
  callActions.dock = () => void seen.push('dock');
});

afterAll(async () => {
  Object.assign(callActions, original);
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let cleanup: () => void = () => undefined;

afterEach(() => {
  cleanup();
  seen.length = 0;
  localStorage.removeItem(BUBBLE_KEY);
  visibleThreadStore.setState({ conversationId: null });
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

const mount = (node: ReactNode): HTMLDivElement => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
    cleanup = () => undefined;
  };
  return host;
};

const pointer = (target: Element, type: string, y: number, x = 100) => act(() => void target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x, clientY: y, button: 0 })));

const key = (target: Element, name: string) => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: name })));

const element = (host: Element, selector: string): HTMLElement => {
  const found = host.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`absent : ${selector}`);
  return found;
};

describe('la vignette poussée contre le bord haut', () => {
  test('forcée au-delà, elle annonce le bandeau sous le doigt puis le devient au lâcher', () => {
    const host = mount(<CallBubble call={call} />);
    const body = element(host, '[data-call-bubble-body]');
    const top = Number.parseFloat(/calc\(([\d.]+)px/.exec(element(host, '[data-call-bubble]').style.translate)?.[1] ?? 'NaN');
    pointer(body, 'pointerdown', 600);
    pointer(body, 'pointermove', 600 - top - 24);
    expect(element(host, '[data-call-bubble-docking]').dataset['callBubbleDocking']).toBe('0.50');
    pointer(body, 'pointermove', 600 - top - 80);
    pointer(body, 'pointerup', 600 - top - 80);
    expect(seen).toEqual(['dock']);
  });

  test('amenée au bord sans forcer, elle reste vignette et ne montre rien du bandeau', async () => {
    const host = mount(<CallBubble call={call} />);
    const body = element(host, '[data-call-bubble-body]');
    const top = Number.parseFloat(/calc\(([\d.]+)px/.exec(element(host, '[data-call-bubble]').style.translate)?.[1] ?? 'NaN');
    pointer(body, 'pointerdown', 600);
    await new Promise((resolve) => setTimeout(resolve, 150));
    pointer(body, 'pointermove', 600 - top);
    expect(host.querySelector('[data-call-bubble-docking]')).toBeNull();
    pointer(body, 'pointerup', 600 - top);
    expect(seen).toEqual([]);
  });

  test('au clavier, flèche haut une fois tout en haut', () => {
    localStorage.setItem(BUBBLE_KEY, JSON.stringify({ edge: 'right', fraction: 0, tier: 'small' }));
    const host = mount(<CallBubble call={call} />);
    key(element(host, '[data-call-bubble-body]'), 'ArrowUp');
    expect(seen).toEqual(['dock']);
  });
});

describe('le bandeau tiré vers le bas', () => {
  const pill = () => mount(<CallPillBar call={{ ...call, display: 'pill' }} away={false} />);

  test('tiré avec force, il redevient la vignette, posée juste sous le haut', () => {
    const host = pill();
    const bar = element(host, '[data-call-pill-bar]');
    pointer(bar, 'pointerdown', 20);
    pointer(bar, 'pointermove', 120);
    expect(element(host, '[data-call-pill-pull]')).not.toBeNull();
    pointer(bar, 'pointermove', 240);
    pointer(bar, 'pointerup', 240);
    expect(seen).toEqual(['collapse']);
    expect(JSON.parse(localStorage.getItem(BUBBLE_KEY) ?? 'null')?.fraction).toBe(0.12);
  });

  test('un tirage léger se relâche, sans rouvrir l’appel', async () => {
    const host = pill();
    const bar = element(host, '[data-call-pill-bar]');
    pointer(bar, 'pointerdown', 20);
    await new Promise((resolve) => setTimeout(resolve, 150));
    pointer(bar, 'pointermove', 50);
    pointer(bar, 'pointerup', 50);
    act(() => element(host, '[data-call-pill-expand]').click());
    expect(seen).toEqual([]);
    expect(host.querySelector('[data-call-pill-pull]')).toBeNull();
  });

  test('au clavier, flèche bas', () => {
    const host = pill();
    key(element(host, '[data-call-pill-expand]'), 'ArrowDown');
    expect(seen).toEqual(['collapse']);
  });

  test('il montre la personne à la place d’un point d’état', () => {
    expect(element(pill(), '[data-call-peer-image]').dataset['callPeerImage']).toBe('avatar');
  });
});

describe('dans la conversation de l’appel audio', () => {
  test('ni bandeau ni vignette ne se voient', async () => {
    visibleThreadStore.setState({ conversationId: 'c-1' });
    const bar = element(mount(<CallPill call={{ ...call, display: 'pill' }} />), '[data-call-pill-bar]');
    expect(bar.getAttribute('aria-hidden')).toBe('true');
    expect(bar.style.opacity).toBe('0');
  });

  test('effacé, le bandeau ne se montre pas non plus le temps de son arrivée : une animation d’opacité ne le révèle pas', () => {
    visibleThreadStore.setState({ conversationId: 'c-1' });
    expect(element(mount(<CallPill call={{ ...call, display: 'pill' }} />), '[data-call-pill-bar]').style.visibility).toBe('hidden');
  });

  test('dans une autre conversation, il se voit', () => {
    visibleThreadStore.setState({ conversationId: 'c-2' });
    const bar = element(mount(<CallPill call={{ ...call, display: 'pill' }} />), '[data-call-pill-bar]');
    expect(bar.style.visibility).not.toBe('hidden');
    expect(bar.style.opacity).toBe('1');
  });
});
