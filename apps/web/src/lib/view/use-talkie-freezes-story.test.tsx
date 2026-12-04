import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useTalkieFreezesStory } from './use-talkie-freezes-story';

/**
 * LA VOIX D'UN TALKIE FIGE LA STORY (#21129, jumelle de `PlaybackInterruption` iOS, #18820) — tant que le bandeau du
 * talkie interrompt le coordinateur de média, la minuterie de la story s'arrête ; elle repart EN PLACE à la fin, et
 * une pause voulue par l'utilisateur survit à la voix.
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

const mounted: Root[] = [];

afterEach(() => {
  act(() => mounted.splice(0).forEach((root) => root.unmount()));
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

const mount = (props: Props): Root => {
  const root = createRoot(document.createElement('div'));
  mounted.push(root);
  act(() => root.render(<Harness {...props} />));
  return root;
};

const counters = () => {
  const counts = { paused: 0, resumed: 0 };
  return { counts, pause: () => void (counts.paused += 1), resume: () => void (counts.resumed += 1) };
};

describe('useTalkieFreezesStory — la story se fige pendant la voix d’un talkie (#21129)', () => {
  test('la voix qui arrive fige la story ; sa fin la fait repartir', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });

    let end = (): void => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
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

    let first = (): void => undefined;
    let second = (): void => undefined;
    act(() => {
      first = coordinator.interrupt();
      second = coordinator.interrupt();
    });
    act(() => first());
    expect(counts.resumed).toBe(0);
    act(() => second());
    expect(counts).toEqual({ paused: 1, resumed: 1 });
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
    expect(counts).toEqual({ paused: 0, resumed: 0 });
  });

  test('fermer la story pendant la voix ne la fait pas repartir après coup', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    const root = mount({ paused: false, pause, resume, coordinator });

    let end = (): void => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => root.unmount());
    mounted.splice(mounted.indexOf(root), 1);
    act(() => end());
    expect(counts).toEqual({ paused: 1, resumed: 0 });
  });
});
