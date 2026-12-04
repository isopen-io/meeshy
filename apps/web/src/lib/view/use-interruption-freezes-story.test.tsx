import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useInterruptionFreezesStory } from './use-interruption-freezes-story';

/**
 * LA VOIX D'UN TALKIE FIGE LA STORY (#21129, jumelle web de `PlaybackInterruption` iOS, #18820) — tant que le
 * coordinateur est interrompu, la minuterie de la story s'arrête ; elle repart EN PLACE à la fin. Une pause voulue
 * par l'utilisateur survit à l'interruption.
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

type Props = {
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly coordinator: MediaCoordinator;
};

function Harness({ coordinator, ...story }: Props) {
  useInterruptionFreezesStory(story, coordinator);
  return null;
}

function mount(props: Props): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Harness {...props} />));
}

const counters = () => {
  const counts = { pauses: 0, resumes: 0 };
  return { counts, pause: () => void counts.pauses++, resume: () => void counts.resumes++ };
};

describe('useInterruptionFreezesStory (#21129)', () => {
  test('la voix d’un talkie fige la story, et sa fin la fait repartir', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });

    let end = (): void => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    expect(counts).toEqual({ pauses: 1, resumes: 0 });

    act(() => end());
    expect(counts).toEqual({ pauses: 1, resumes: 1 });
  });

  test('une story ouverte PENDANT la voix naît figée', () => {
    const coordinator = createMediaCoordinator();
    const end = coordinator.interrupt();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });
    expect(counts.pauses).toBe(1);

    act(() => end());
    expect(counts.resumes).toBe(1);
  });

  test('deux voix qui se chevauchent : la story ne repart qu’à la fin de la dernière', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });

    let first = (): void => undefined;
    let second = (): void => undefined;
    act(() => {
      first = coordinator.interrupt();
      second = coordinator.interrupt();
    });
    act(() => first());
    expect(counts.resumes).toBe(0);
    act(() => second());
    expect(counts).toEqual({ pauses: 1, resumes: 1 });
  });

  test('une pause VOULUE survit à la voix — sa fin ne la reprend pas', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: true, pause, resume, coordinator });

    let end = (): void => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => end());
    expect(counts).toEqual({ pauses: 0, resumes: 0 });
  });
});
