import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callStore } from '@/lib/calls/call-store';
import { baseCall } from '@/lib/calls/engine-session';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useInterruptionFreezesStory } from './use-interruption-freezes-story';

/**
 * UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY (#8727, jumelle de #8725 ;
 * #21129, jumelle de #18820) — la minuterie s'arrête à l'arrivée de l'appel ou
 * de la voix, reprend EN PLACE à la fin de la dernière ; une pause voulue survit.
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
  useInterruptionFreezesStory(props);
  return null;
}

function mount(props: Props): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Harness {...props} />));
}

const ringing = () => baseCall({ conversationId: 'c1', media: 'audio', title: 'Grace', avatar: null, isGroup: false }, 'incoming', { kind: 'incoming' });

describe('useInterruptionFreezesStory — un appel', () => {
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
});

describe('useInterruptionFreezesStory — la voix d’un talkie reçu (#21129)', () => {
  test('la voix met la story en pause ; sa fin la reprend en place', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    let resumed = 0;
    mount({ paused: false, pause: () => paused++, resume: () => resumed++, coordinator });
    let end = () => undefined as void;
    act(() => {
      end = coordinator.interrupt();
    });
    expect(paused).toBe(1);
    expect(resumed).toBe(0);
    act(() => end());
    expect(resumed).toBe(1);
  });

  test('une pause VOULUE survit à la voix', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    let resumed = 0;
    mount({ paused: true, pause: () => paused++, resume: () => resumed++, coordinator });
    let end = () => undefined as void;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => end());
    expect(paused).toBe(0);
    expect(resumed).toBe(0);
  });

  test('un appel qui dure après la voix garde la story figée jusqu’à sa propre fin', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    let resumed = 0;
    mount({ paused: false, pause: () => paused++, resume: () => resumed++, coordinator });
    let end = () => undefined as void;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => callStore.setState({ call: ringing() }));
    act(() => end());
    expect(resumed).toBe(0);
    act(() => callStore.setState({ call: null }));
    expect(paused).toBe(1);
    expect(resumed).toBe(1);
  });

  test('une voix déjà en cours à l’ouverture fige la story dès le départ', () => {
    const coordinator = createMediaCoordinator();
    const end = coordinator.interrupt();
    let paused = 0;
    let resumed = 0;
    mount({ paused: false, pause: () => paused++, resume: () => resumed++, coordinator });
    expect(paused).toBe(1);
    act(() => end());
    expect(resumed).toBe(1);
  });
});
