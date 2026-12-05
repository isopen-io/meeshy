import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MeeshyTalkieSpectrum, startSpectrumLoop } from './meeshy-talkie-spectrum';

beforeAll(() => {
  ensureHappyDomRegistered();
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const frames = () => {
  const queue: ((time: number) => void)[] = [];
  return {
    schedule: (callback: (time: number) => void): number => queue.push(callback),
    cancel: (): void => undefined,
    pending: (): number => queue.length,
    step: (time: number): void => queue.shift()?.(time),
  };
};

describe('le spectre du talkie suit le son joué à l’instant (#21693)', () => {
  test('en lecture, chaque image lit le niveau instantané et dessine', () => {
    const clock = frames();
    const drawn: number[] = [];
    let level = 0.8;
    startSpectrumLoop({ reading: { level: () => level }, playing: true, rest: 0.5, reduced: false, state: { smoothed: 0 }, draw: (smoothed) => drawn.push(smoothed), ...clock });
    clock.step(16);
    level = 0.1;
    clock.step(32);
    expect(drawn.length).toBe(3);
    expect(drawn[1]).toBeGreaterThan(drawn[0] ?? 0);
    expect(clock.pending()).toBe(1);
  });

  test('après la pause, les barres retombent au niveau de pose puis plus aucune image n’est planifiée', () => {
    const clock = frames();
    const drawn: number[] = [];
    startSpectrumLoop({ reading: { level: () => 1 }, playing: false, rest: 0.5, reduced: false, state: { smoothed: 1 }, draw: (smoothed) => drawn.push(smoothed), ...clock });
    for (let i = 0; i < 400 && clock.pending() > 0; i += 1) clock.step(i * 16);
    expect(clock.pending()).toBe(0);
    expect(drawn.at(-1)).toBe(0.5);
    expect(drawn[1]).toBeLessThan(1);
  });

  test('mettre en pause dans un silence ne fait jamais remonter les barres vers leur pose', () => {
    const state = { smoothed: 0.5 };
    const playing = frames();
    startSpectrumLoop({ reading: { level: () => 0 }, playing: true, rest: 0.5, reduced: false, state, draw: () => undefined, ...playing });
    for (let i = 1; i <= 40; i += 1) playing.step(i * 16);
    const atPause = state.smoothed;
    expect(atPause).toBeLessThan(0.5);
    const paused = frames();
    const drawn: number[] = [];
    startSpectrumLoop({ reading: { level: () => 0 }, playing: false, rest: 0.5, reduced: false, state, draw: (smoothed) => drawn.push(smoothed), ...paused });
    for (let i = 0; i < 400 && paused.pending() > 0; i += 1) paused.step(i * 16);
    expect(Math.max(...drawn)).toBeLessThanOrEqual(atPause);
    expect(paused.pending()).toBe(0);
  });

  test('avant toute écoute, les barres prennent la pose que donne la forme d’onde', () => {
    const clock = frames();
    const drawn: number[] = [];
    startSpectrumLoop({ reading: { level: () => 0 }, playing: false, rest: 0.7, reduced: false, state: { smoothed: 0.5 }, draw: (smoothed) => drawn.push(smoothed), ...clock });
    for (let i = 0; i < 400 && clock.pending() > 0; i += 1) clock.step(i * 16);
    expect(drawn.at(-1)).toBe(0.7);
  });

  test('le suivi du niveau ne dépend pas de la cadence : au mouvement réduit (100 ms), la voix est suivie aussi vite', () => {
    const fluid = frames();
    const fluidState = { smoothed: 0 };
    startSpectrumLoop({ reading: { level: () => 0.9 }, playing: true, rest: 0.5, reduced: false, state: fluidState, draw: () => undefined, ...fluid });
    for (let i = 1; i <= 7; i += 1) fluid.step(i * (1000 / 60));
    const reduced = frames();
    const reducedState = { smoothed: 0 };
    startSpectrumLoop({ reading: { level: () => 0.9 }, playing: true, rest: 0.5, reduced: true, state: reducedState, draw: () => undefined, ...reduced });
    reduced.step(1000);
    reduced.step(1100);
    expect(reducedState.smoothed).toBeCloseTo(fluidState.smoothed, 6);
  });

  test('au repos, la houle s’arrête : le temps dessiné reste 0', () => {
    const clock = frames();
    const times: number[] = [];
    startSpectrumLoop({ reading: { level: () => 0.5 }, playing: false, rest: 0.5, reduced: false, state: { smoothed: 0.5 }, draw: (_s, timeS) => times.push(timeS), ...clock });
    expect(times).toEqual([0]);
    expect(clock.pending()).toBe(0);
  });

  test('avec le mouvement réduit, le niveau est suivi sans oscillation', () => {
    const clock = frames();
    const times: number[] = [];
    startSpectrumLoop({ reading: { level: () => 0.9 }, playing: true, rest: 0.5, reduced: true, state: { smoothed: 0 }, draw: (_s, timeS) => times.push(timeS), ...clock });
    clock.step(1_000);
    clock.step(2_000);
    expect(times.every((time) => time === 0)).toBe(true);
  });

  test('le canevas est décoratif et porte son repère', () => {
    const markup = renderToStaticMarkup(<MeeshyTalkieSpectrum reading={{ level: () => 0 }} playing={false} restLevel={0.5} data={{ 'data-voice-spectrum': '' }} />);
    expect(markup).toContain('<canvas');
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('data-voice-spectrum');
  });

  test('en lecture, l’avancement qui déplace le niveau de pose ne remet pas la houle à zéro', () => {
    const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    globals.IS_REACT_ACT_ENVIRONMENT = true;
    const prototype = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
    const original = prototype.getContext;
    const context = { setTransform: () => undefined, clearRect: () => undefined, beginPath: () => undefined, roundRect: () => undefined, fill: () => undefined, fillRect: () => undefined, fillStyle: '', globalAlpha: 1 };
    prototype.getContext = () => context;
    const cancelled: number[] = [];
    const originalCancel = globalThis.cancelAnimationFrame;
    globalThis.cancelAnimationFrame = (handle: number) => {
      cancelled.push(handle);
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const reading = { level: () => 0.7 };
    try {
      act(() => root.render(<MeeshyTalkieSpectrum reading={reading} playing restLevel={0.5} />));
      act(() => root.render(<MeeshyTalkieSpectrum reading={reading} playing restLevel={0.6} />));
      act(() => root.render(<MeeshyTalkieSpectrum reading={reading} playing restLevel={0.7} />));
      expect(cancelled).toEqual([]);
    } finally {
      act(() => root.unmount());
      container.remove();
      prototype.getContext = original;
      globalThis.cancelAnimationFrame = originalCancel;
      delete globals.IS_REACT_ACT_ENVIRONMENT;
    }
  });
});
