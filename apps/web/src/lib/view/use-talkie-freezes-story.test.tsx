import { readFileSync } from 'node:fs';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useTalkieFreezesStory } from './use-talkie-freezes-story';

/**
 * LA VOIX D'UN TALKIE GÈLE LA STORY (#21129, jumelle de `PlaybackInterruption` iOS, #18820) — tant que le
 * coordinateur de média est interrompu, la minuterie de la story s'arrête ; elle reprend EN PLACE à la fin. Une
 * pause voulue par l'utilisateur survit à la voix.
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

const mounted: { root: Root | null } = { root: null };

afterEach(() => {
  act(() => mounted.root?.unmount());
  mounted.root = null;
});

type Props = {
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly coordinator: MediaCoordinator;
};

function Harness(props: Props) {
  useTalkieFreezesStory(props);
  return null;
}

const render = (props: Props): void => {
  if (mounted.root === null) mounted.root = createRoot(document.createElement('div'));
  const root = mounted.root;
  act(() => root.render(<Harness {...props} />));
};

const interruptIn = (coordinator: MediaCoordinator): (() => void) => {
  const holder: { end: () => void } = { end: () => undefined };
  act(() => {
    holder.end = coordinator.interrupt();
  });
  return holder.end;
};

const counters = () => {
  const counts = { pauses: 0, resumes: 0 };
  return { counts, pause: () => (counts.pauses += 1), resume: () => (counts.resumes += 1) };
};

describe('useTalkieFreezesStory', () => {
  test('la voix d’un talkie fige la story ; sa fin la fait repartir', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    render({ paused: false, pause, resume, coordinator });

    const end = interruptIn(coordinator);
    expect(counts.pauses).toBe(1);
    expect(counts.resumes).toBe(0);

    render({ paused: true, pause, resume, coordinator });
    act(() => end());
    expect(counts.resumes).toBe(1);
  });

  test('deux voix qui se chevauchent ne font repartir la story qu’à la fin de la dernière', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    render({ paused: false, pause, resume, coordinator });

    const first = interruptIn(coordinator);
    render({ paused: true, pause, resume, coordinator });
    const second = interruptIn(coordinator);
    act(() => first());
    expect(counts.resumes).toBe(0);
    act(() => second());
    expect(counts.pauses).toBe(1);
    expect(counts.resumes).toBe(1);
  });

  test('une story ouverte pendant la voix s’ouvre figée', () => {
    const coordinator = createMediaCoordinator();
    const end = coordinator.interrupt();
    const { counts, pause, resume } = counters();

    render({ paused: false, pause, resume, coordinator });

    expect(counts.pauses).toBe(1);
    end();
  });

  test('une pause VOULUE survit à la voix — sa fin ne la reprend pas', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    render({ paused: true, pause, resume, coordinator });

    const end = interruptIn(coordinator);
    act(() => end());

    expect(counts.pauses).toBe(0);
    expect(counts.resumes).toBe(0);
  });

  test('le lecteur de story se fige pendant la voix d’un talkie', () => {
    const source = readFileSync(new URL('../../routes/story.tsx', import.meta.url), 'utf8');

    expect(/\buseTalkieFreezesStory\(\{ paused, pause, resume \}\)/.test(source)).toBe(true);
  });
});
