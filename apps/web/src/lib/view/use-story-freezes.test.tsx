import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callStore } from '@/lib/calls/call-store';
import { baseCall } from '@/lib/calls/engine-session';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useStoryFreezes } from './use-story-freezes';

/**
 * UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY (#8727, #21129, jumelles de `PlaybackInterruption` iOS) — la
 * minuterie s'arrête, reprend EN PLACE à la fin de la DERNIÈRE cause ; une pause voulue survit.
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
  callStore.setState({ call: null });
});

type Props = {
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly coordinator: MediaCoordinator;
};

/* La story réelle bascule `paused` : le harnais fait de même, pour que les relais entre causes soient observables. */
function Harness({ coordinator, paused: initial, pause, resume }: Props) {
  const [paused, setPaused] = useState(initial);
  useStoryFreezes(
    {
      paused,
      pause: () => {
        pause();
        setPaused(true);
      },
      resume: () => {
        resume();
        setPaused(false);
      },
    },
    coordinator,
  );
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

const ringing = () => baseCall({ conversationId: 'c1', media: 'audio', title: 'Grace', avatar: null, isGroup: false }, 'incoming', { kind: 'incoming' });

describe('useStoryFreezes — un appel (#8727)', () => {
  test('un appel qui arrive met la story en pause ; sa fin la reprend', () => {
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator: createMediaCoordinator() });
    act(() => callStore.setState({ call: ringing() }));
    expect(counts.pauses).toBe(1);
    act(() => callStore.setState({ call: null }));
    expect(counts.resumes).toBe(1);
  });

  test('une pause VOULUE survit à l’appel — sa fin ne la reprend pas', () => {
    const { counts, pause, resume } = counters();
    mount({ paused: true, pause, resume, coordinator: createMediaCoordinator() });
    act(() => callStore.setState({ call: ringing() }));
    act(() => callStore.setState({ call: null }));
    expect(counts).toEqual({ pauses: 0, resumes: 0 });
  });
});

describe('useStoryFreezes — la voix d’un talkie (#21129)', () => {
  test('la voix fige la story, et sa fin la fait repartir', () => {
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

describe('useStoryFreezes — un appel et une voix qui se relaient', () => {
  test('un appel qui se termine PENDANT la voix ne relance pas la story, même un instant', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });
    act(() => callStore.setState({ call: ringing() }));
    let end = (): void => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => callStore.setState({ call: null }));
    expect(counts).toEqual({ pauses: 1, resumes: 0 });
    act(() => end());
    expect(counts).toEqual({ pauses: 1, resumes: 1 });
  });

  test('une voix qui finit PENDANT l’appel ne relance pas la story', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });
    let end = (): void => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => callStore.setState({ call: ringing() }));
    act(() => end());
    expect(counts).toEqual({ pauses: 1, resumes: 0 });
    act(() => callStore.setState({ call: null }));
    expect(counts).toEqual({ pauses: 1, resumes: 1 });
  });
});
