import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { BUBBLE_KEY, type BubblePlacement } from './call-bubble';
import { useBubbleDrag } from './use-bubble-drag';
import { useBubbleEdgePill } from './use-bubble-edge-pill';
import { useBubblePinch } from './use-bubble-pinch';
import { useBubblePlacement } from './use-bubble-placement';

/** #26107 — chaque geste de la vignette a son crochet, témoin sur son contrat : une entrée de pointeur rend une pose. */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let roots: { readonly root: Root; readonly host: HTMLElement }[] = [];

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  roots.forEach(({ root, host }) => {
    act(() => root.unmount());
    host.remove();
  });
  roots = [];
  localStorage.removeItem(BUBBLE_KEY);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

function hook<T>(use: () => T) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });
  const ref: { current: T | null } = { current: null };
  function Probe() {
    ref.current = use();
    return null;
  }
  const render = () => act(() => root.render(<Probe />));
  render();
  const get = (): T => {
    if (ref.current === null) throw new Error('crochet non monté');
    return ref.current;
  };
  return { get, render };
}

const at = (x: number, y: number, pointerId = 1, timeStamp = 0) => ({ pointerId, clientX: x, clientY: y, timeStamp });
const PLACEMENT: BubblePlacement = { edge: 'right', fraction: 0.15, tier: 'small' };

describe('la place de la vignette', () => {
  test('lue sur l’appareil, et retenue quand on la pose', () => {
    const { get } = hook(useBubblePlacement);
    expect(get().placement).toEqual(PLACEMENT);
    act(() => get().place({ edge: 'left', fraction: 0.5, tier: 'large' }));
    expect(get().placement.edge).toBe('left');
    expect(JSON.parse(localStorage.getItem(BUBBLE_KEY) ?? 'null')).toEqual({ edge: 'left', fraction: 0.5, tier: 'large' });
  });
});

describe('le glissé', () => {
  test('sous le seuil du toucher, la pose ne bouge pas et le clic ouvre', () => {
    const { get } = hook(useBubbleDrag);
    act(() => get().press(at(100, 100)));
    let moved: unknown = 'jamais';
    act(() => void (moved = get().move(at(103, 100))));
    expect(moved).toBeNull();
    expect(get().drag).toBeNull();
    act(() => void get().lift(at(103, 100)));
    expect(get().consumeTap()).toBe(true);
  });

  test('au-delà, la pose suit le doigt ; lâché, il rend le trajet et n’ouvre pas', () => {
    const { get } = hook(useBubbleDrag);
    act(() => get().press(at(100, 100, 1, 0)));
    act(() => void get().move(at(160, 130, 1, 20)));
    expect(get().drag).toEqual({ x: 60, y: 30 });
    let lifted: ReturnType<ReturnType<typeof useBubbleDrag>['lift']> = null;
    act(() => void (lifted = get().lift(at(160, 130, 1, 20))));
    expect(lifted).toMatchObject({ moved: { x: 60, y: 30 }, velocity: { x: 3, y: 1.5 } });
    expect(get().drag).toBeNull();
    expect(get().consumeTap()).toBe(false);
    expect(get().consumeTap()).toBe(true);
  });

  test('abandonné pour un pincement : plus de pose, et le clic qui suit n’ouvre pas', () => {
    const { get } = hook(useBubbleDrag);
    act(() => get().press(at(100, 100)));
    act(() => void get().move(at(160, 100)));
    act(() => get().abandon());
    expect(get().drag).toBeNull();
    expect(get().consumeTap()).toBe(false);
  });
});

describe('le pincement et la molette', () => {
  test('deux doigts écartés rendent l’échelle, lâchés la rendent une fois', () => {
    const { get } = hook(useBubblePinch);
    let started = false;
    act(() => void (started = get().down(at(100, 100, 1), true)));
    expect(started).toBe(false);
    act(() => void (started = get().down(at(200, 100, 2), true)));
    expect(started).toBe(true);
    expect(get().scale).toBe(1);
    act(() => void get().move(at(250, 100, 2)));
    expect(get().scale).toBe(1.5);
    let released: number | null = null;
    act(() => void (released = get().up(at(250, 100, 2))));
    expect(released).toBe(1.5);
    expect(get().scale).toBeNull();
    act(() => void (released = get().up(at(100, 100, 1))));
    expect(released).toBeNull();
  });

  test('sur la pilule de bord, le second doigt ne pince pas', () => {
    const { get } = hook(useBubblePinch);
    act(() => void get().down(at(100, 100, 1), false));
    let started = true;
    act(() => void (started = get().down(at(200, 100, 2), false)));
    expect(started).toBe(false);
    expect(get().scale).toBeNull();
  });

  test('la molette cumule, puis passe un palier', () => {
    const { get } = hook(useBubblePinch);
    expect(get().wheelStep('small', -30)).toBe('small');
    expect(get().wheelStep('small', -30)).toBe('medium');
  });
});

describe('la pilule de bord', () => {
  const mountPill = () => {
    const places: BubblePlacement[] = [];
    const frame = { current: null };
    let held = false;
    const probe = hook(() => useBubbleEdgePill({ frame, held, placement: PLACEMENT, place: (next) => places.push(next), viewport: { width: 390, height: 844 }, size: { width: 136, height: 104 } }));
    const hold = (next: boolean) => {
      held = next;
      probe.render();
    };
    return { ...probe, places, hold };
  };

  test('rangée contre un bord à sa hauteur, puis sortie', () => {
    const { get, places } = mountPill();
    expect(get().pill).toBeNull();
    act(() => get().stow(300, 'left'));
    expect(get().pill).toBe(300);
    expect(places.at(-1)?.edge).toBe('left');
    act(() => get().unstow(300));
    expect(get().pill).toBeNull();
    expect(places).toHaveLength(2);
  });

  test('sa hauteur ne quitte pas l’écran, et la réouverture rend la vignette', () => {
    const { get, hold } = mountPill();
    act(() => get().stow(5000, 'right'));
    expect(get().pill).toBe(844 - 18);
    hold(true);
    hold(false);
    expect(get().pill).toBeNull();
  });

  test('lâchée près de son bord elle glisse, tirée loin elle redevient la vignette', () => {
    const { get } = mountPill();
    act(() => get().stow(300, 'right'));
    act(() => get().release({ x: -10, y: 40 }, 0));
    expect(get().pill).toBe(340);
    act(() => get().release({ x: -100, y: 0 }, 0));
    expect(get().pill).toBeNull();
  });
});
