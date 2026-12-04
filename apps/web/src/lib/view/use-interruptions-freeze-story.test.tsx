import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callStore } from '@/lib/calls/call-store';
import { baseCall } from '@/lib/calls/engine-session';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useInterruptionsFreezeStory } from './use-interruptions-freeze-story';

/**
 * UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY (#8727 et #21129, jumelles de
 * `PlaybackInterruption` iOS) — la minuterie s'arrête au début de
 * l'interruption, reprend EN PLACE à sa fin ; une pause voulue survit.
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
  useInterruptionsFreezeStory(props);
  return null;
}

function mount(props: Props): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Harness {...props} />));
}

const ringing = () => baseCall({ conversationId: 'c1', media: 'audio', title: 'Grace', avatar: null, isGroup: false }, 'incoming', { kind: 'incoming' });

describe('useInterruptionsFreezeStory', () => {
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

  test('la voix d’un talkie fige la story ; sa fin la reprend en place (#21129)', () => {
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

  test('un appel qui se termine pendant la voix d’un talkie ne relance pas la story (#21129)', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    let resumed = 0;
    mount({ paused: false, pause: () => paused++, resume: () => resumed++, coordinator });
    act(() => callStore.setState({ call: ringing() }));
    let end: () => void = () => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => callStore.setState({ call: null }));
    expect(resumed).toBe(0);
    act(() => end());
    expect(paused).toBe(1);
    expect(resumed).toBe(1);
  });

  test('une pause VOULUE survit à la voix d’un talkie (#21129)', () => {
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
});
