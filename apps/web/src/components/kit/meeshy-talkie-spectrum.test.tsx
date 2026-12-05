import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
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
});
