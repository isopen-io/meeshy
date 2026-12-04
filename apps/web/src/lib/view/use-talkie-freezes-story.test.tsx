import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useTalkieFreezesStory } from './use-talkie-freezes-story';

/**
 * LA VOIX D'UN TALKIE GÈLE LA STORY (#21129, jumelle web de `PlaybackInterruption` iOS, #18820) — la minuterie
 * s'arrête au début de l'interruption, reprend EN PLACE à sa fin ; une pause voulue survit.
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

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

type Props = { readonly paused: boolean; readonly pause: () => void; readonly resume: () => void; readonly coordinator: MediaCoordinator };

function Harness(props: Props) {
  useTalkieFreezesStory(props);
  return null;
}

function mount(props: Props): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Harness {...props} />));
}

const interruptIn = (coordinator: MediaCoordinator): (() => void) => {
  let end: () => void = () => undefined;
  act(() => {
    end = coordinator.interrupt();
  });
  return end;
};

const counters = () => {
  const counts = { paused: 0, resumed: 0 };
  return { counts, pause: () => void (counts.paused += 1), resume: () => void (counts.resumed += 1) };
};

describe('useTalkieFreezesStory', () => {
  test('la voix d’un talkie met la story en pause ; la fin de l’interruption la reprend', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });
    const end = interruptIn(coordinator);
    expect(counts).toEqual({ paused: 1, resumed: 0 });
    act(() => end());
    expect(counts).toEqual({ paused: 1, resumed: 1 });
  });

  test('une story ouverte PENDANT la voix s’ouvre figée', () => {
    const coordinator = createMediaCoordinator();
    const end = coordinator.interrupt();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });
    expect(counts.paused).toBe(1);
    act(() => end());
    expect(counts.resumed).toBe(1);
  });

  test('deux voix qui se chevauchent : la story ne repart qu’à la fin de la dernière', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });
    const first = interruptIn(coordinator);
    const second = interruptIn(coordinator);
    act(() => first());
    expect(counts.resumed).toBe(0);
    act(() => second());
    expect(counts).toEqual({ paused: 1, resumed: 1 });
  });

  test('une pause VOULUE survit à la voix — sa fin ne la reprend pas', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: true, pause, resume, coordinator });
    const end = interruptIn(coordinator);
    act(() => end());
    expect(counts).toEqual({ paused: 0, resumed: 0 });
  });

  test('démontée, la story ne s’abonne plus', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });
    act(() => root.unmount());
    const end = coordinator.interrupt();
    end();
    expect(counts).toEqual({ paused: 0, resumed: 0 });
  });
});
