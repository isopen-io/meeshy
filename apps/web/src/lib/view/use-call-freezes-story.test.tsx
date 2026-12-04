import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callStore } from '@/lib/calls/call-store';
import { baseCall } from '@/lib/calls/engine-session';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useCallFreezesStory } from './use-call-freezes-story';

/**
 * UN APPEL GÈLE LA STORY (#8727, jumelle de #8725) — la minuterie s'arrête à
 * l'arrivée de l'appel, reprend EN PLACE à sa fin ; une pause voulue survit.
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
  readonly coordinator?: MediaCoordinator;
};

function Harness(props: Props) {
  useCallFreezesStory(props);
  return null;
}

function mount(props: Props): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Harness {...props} />));
}

const ringing = () => baseCall({ conversationId: 'c1', media: 'audio', title: 'Grace', avatar: null, isGroup: false }, 'incoming', { kind: 'incoming' });

describe('useCallFreezesStory', () => {
  test('un appel qui arrive met la story en pause ; sa fin la reprend', () => {
    let paused = 0;
    let resumed = 0;
    mount({ paused: false, pause: () => paused++, resume: () => resumed++ });
    act(() => callStore.setState({ call: ringing() }));
    expect(paused).toBe(1);
    act(() => callStore.setState({ call: null }));
    expect(resumed).toBe(1);
  });

  test('une pause VOULUE survit à l’appel — sa fin ne la reprend pas', () => {
    let paused = 0;
    let resumed = 0;
    mount({ paused: true, pause: () => paused++, resume: () => resumed++ });
    act(() => callStore.setState({ call: ringing() }));
    act(() => callStore.setState({ call: null }));
    expect(paused).toBe(0);
    expect(resumed).toBe(0);
  });

  test('la voix d’un talkie reçu fige la story ; sa fin la fait repartir à sa place (#21129)', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    let resumed = 0;
    mount({ paused: false, pause: () => paused++, resume: () => resumed++, coordinator });
    let end: () => void = () => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    expect(paused).toBe(1);
    expect(resumed).toBe(0);
    act(() => end());
    expect(resumed).toBe(1);
  });

  test('une pause VOULUE survit à la voix du talkie — sa fin ne la reprend pas', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    let resumed = 0;
    mount({ paused: true, pause: () => paused++, resume: () => resumed++, coordinator });
    let end: () => void = () => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => end());
    expect(paused).toBe(0);
    expect(resumed).toBe(0);
  });

  test('ouverte pendant la voix, la story attend la fin pour avancer', () => {
    const coordinator = createMediaCoordinator();
    const end = coordinator.interrupt();
    let paused = 0;
    let resumed = 0;
    mount({ paused: false, pause: () => paused++, resume: () => resumed++, coordinator });
    expect(paused).toBe(1);
    act(() => end());
    expect(resumed).toBe(1);
  });

  test('l’appel et la voix se cumulent : la story ne repart qu’à la fin des deux', () => {
    const coordinator = createMediaCoordinator();
    const state = { paused: false };
    let resumed = 0;
    const props = (): Props => ({
      paused: state.paused,
      pause: () => {
        state.paused = true;
      },
      resume: () => {
        state.paused = false;
        resumed++;
      },
      coordinator,
    });
    mount(props());
    act(() => callStore.setState({ call: ringing() }));
    act(() => root.render(<Harness {...props()} />));
    let end: () => void = () => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => root.render(<Harness {...props()} />));
    act(() => callStore.setState({ call: null }));
    act(() => root.render(<Harness {...props()} />));
    expect(resumed).toBe(0);
    act(() => end());
    act(() => root.render(<Harness {...props()} />));
    expect(resumed).toBe(1);
  });

  test('démontée pendant la voix, la story n’écoute plus le coordinateur', () => {
    const coordinator = createMediaCoordinator();
    let resumed = 0;
    mount({ paused: false, pause: () => undefined, resume: () => resumed++, coordinator });
    let end: () => void = () => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => root.unmount());
    end();
    expect(resumed).toBe(0);
  });
});
