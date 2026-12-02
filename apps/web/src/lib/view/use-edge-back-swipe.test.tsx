import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useEdgeBackSwipe } from './use-edge-back-swipe';

/**
 * **LE GLISSÉ DU BORD, SUR L'ÉCRAN** (#21339) — l'écran suit le doigt image par
 * image, se remet en place si on lâche avant 75 %, part et rend la main au
 * retour au-delà. Le geste ne vaut que quand il est armé, et il part de la
 * lisière de début : la gauche en LTR, la droite en RTL.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

type Mounted = { readonly root: Root; readonly host: HTMLElement };
const mounted: Mounted[] = [];

afterEach(() => {
  mounted.splice(0).forEach(({ root, host }) => {
    act(() => root.unmount());
    host.remove();
  });
  document.documentElement.dir = 'ltr';
});

function Probe({ enabled, onBack }: { readonly enabled: boolean; readonly onBack: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEdgeBackSwipe({ target: ref, enabled, onBack });
  return <div ref={ref} data-probe="" />;
}

const mount = (enabled: boolean) => {
  const backs: number[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  act(() => root.render(<Probe enabled={enabled} onBack={() => backs.push(1)} />));
  const screen = host.querySelector<HTMLElement>('[data-probe]');
  if (screen === null) throw new Error('écran absent');
  return { screen, backs };
};

const touchEvent = (type: string, x: number, y = 300): Event => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = [{ clientX: x, clientY: y }];
  Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : point });
  Object.defineProperty(event, 'changedTouches', { value: point });
  return event;
};

const drag = (points: readonly number[]) => {
  const [first, ...rest] = points;
  act(() => {
    document.body.dispatchEvent(touchEvent('touchstart', first ?? 0));
    for (const x of rest) document.body.dispatchEvent(touchEvent('touchmove', x));
  });
};

const release = (x: number) => {
  act(() => {
    document.body.dispatchEvent(touchEvent('touchend', x));
  });
};

const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

describe('le glissé du bord de début', () => {
  test('l’écran suit le doigt, dans le sens de la lecture', () => {
    const { screen } = mount(true);
    drag([4, 60, 200]);
    expect(screen.style.transform).toBe('translateX(196px)');
  });

  test('un glissé suivi vers le bord arrête l’écran au bord, jamais au-delà', () => {
    const { screen } = mount(true);
    drag([4, 80, 2]);
    expect(screen.style.transform).toBe('translateX(0px)');
  });

  test('lâché avant 75 %, sans élan : l’écran revient, aucun retour', async () => {
    const { screen, backs } = mount(true);
    const width = window.innerWidth;
    const short = Math.round(width * 0.5);
    drag([4, 100, short, short]);
    release(short);
    await wait(400);
    expect(backs).toHaveLength(0);
    expect(screen.style.transform).toBe('');
  });

  test('lâché au-delà de 75 % : l’écran part et le retour a lieu', async () => {
    const { screen, backs } = mount(true);
    const far = Math.round(window.innerWidth * 0.9);
    drag([4, 100, far, far]);
    release(far);
    expect(screen.style.transform).toBe(`translateX(${window.innerWidth}px)`);
    await wait(400);
    expect(backs).toHaveLength(1);
  });

  test('un glissé parti du milieu de l’écran ne fait rien', async () => {
    const { screen, backs } = mount(true);
    drag([200, 260, 900, 900]);
    release(900);
    await wait(400);
    expect(screen.style.transform).toBe('');
    expect(backs).toHaveLength(0);
  });

  test('un geste vertical parti du bord reste à l’écran', () => {
    const { screen } = mount(true);
    act(() => {
      document.body.dispatchEvent(touchEvent('touchstart', 4, 300));
      document.body.dispatchEvent(touchEvent('touchmove', 8, 380));
      document.body.dispatchEvent(touchEvent('touchmove', 120, 420));
    });
    expect(screen.style.transform).toBe('');
  });

  test('désarmé, le bord ne fait rien', async () => {
    const { screen, backs } = mount(false);
    const far = Math.round(window.innerWidth * 0.9);
    drag([4, 100, far, far]);
    release(far);
    await wait(400);
    expect(screen.style.transform).toBe('');
    expect(backs).toHaveLength(0);
  });

  test('en RTL, le geste part du bord droit vers la gauche', async () => {
    document.documentElement.dir = 'rtl';
    const { screen, backs } = mount(true);
    const width = window.innerWidth;
    drag([width - 4, width - 100]);
    expect(screen.style.transform).toBe('translateX(-96px)');
    const far = Math.round(width * 0.05);
    act(() => {
      document.body.dispatchEvent(touchEvent('touchmove', far));
      document.body.dispatchEvent(touchEvent('touchmove', far));
    });
    release(far);
    await wait(400);
    expect(backs).toHaveLength(1);
  });

  test('le geste suivi est confisqué à l’écran : il ne défile pas et ses gestes ne le voient pas', () => {
    mount(true);
    const seen: string[] = [];
    const listener = () => seen.push('move');
    document.body.addEventListener('touchmove', listener);
    const move = touchEvent('touchmove', 120);
    act(() => {
      document.body.dispatchEvent(touchEvent('touchstart', 4));
      document.body.dispatchEvent(move);
    });
    document.body.removeEventListener('touchmove', listener);
    expect(move.defaultPrevented).toBe(true);
    expect(seen).toHaveLength(0);
  });

  test('les pointeurs du même doigt : l’écran reçoit pointercancel au moment décidé, puis plus rien', () => {
    const { screen } = mount(true);
    const seen: string[] = [];
    for (const type of ['pointercancel', 'pointermove', 'pointerup']) screen.addEventListener(type, () => seen.push(type));
    const pointer = (type: string, x: number) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 300, pointerId: 7, pointerType: 'touch', isPrimary: true });
    act(() => {
      screen.dispatchEvent(pointer('pointerdown', 4));
      document.body.dispatchEvent(touchEvent('touchstart', 4));
      document.body.dispatchEvent(touchEvent('touchmove', 120));
      screen.dispatchEvent(pointer('pointermove', 120));
      screen.dispatchEvent(pointer('pointerup', 120));
    });
    expect(seen).toEqual(['pointercancel']);
  });
});
