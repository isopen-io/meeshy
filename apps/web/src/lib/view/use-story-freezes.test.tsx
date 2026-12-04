import { readFileSync } from 'node:fs';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callStore } from '@/lib/calls/call-store';
import { baseCall } from '@/lib/calls/engine-session';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useStoryFreezes } from './use-story-freezes';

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
  useStoryFreezes(props);
  return null;
}

function mount(props: Props): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Harness {...props} />));
}

const ringing = () => baseCall({ conversationId: 'c1', media: 'audio', title: 'Grace', avatar: null, isGroup: false }, 'incoming', { kind: 'incoming' });

describe('useStoryFreezes', () => {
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

/**
 * LA VOIX D'UN TALKIE GÈLE LA STORY (#21129, jumelle de `PlaybackInterruption`
 * iOS, #18820) — tant que le bandeau du talkie reçu interrompt le coordinateur
 * de média, la story ne défile pas ; elle repart à sa place à la fin.
 */
describe('useStoryFreezes — la voix d’un talkie', () => {
  test('la voix d’un talkie met la story en pause ; sa fin la reprend', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    let resumed = 0;
    mount({ paused: false, pause: () => paused++, resume: () => resumed++, coordinator });
    let endVoice = (): void => undefined;
    act(() => {
      endVoice = coordinator.interrupt();
    });
    expect(paused).toBe(1);
    expect(resumed).toBe(0);
    act(() => endVoice());
    expect(resumed).toBe(1);
  });

  test('une story ouverte pendant la voix reste figée jusqu’à sa fin', () => {
    const coordinator = createMediaCoordinator();
    const endVoice = coordinator.interrupt();
    let paused = 0;
    let resumed = 0;
    mount({ paused: false, pause: () => paused++, resume: () => resumed++, coordinator });
    expect(paused).toBe(1);
    act(() => endVoice());
    expect(resumed).toBe(1);
  });

  test('une pause VOULUE survit à la voix — sa fin ne la reprend pas', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    let resumed = 0;
    mount({ paused: true, pause: () => paused++, resume: () => resumed++, coordinator });
    act(() => coordinator.interrupt()());
    expect(paused).toBe(0);
    expect(resumed).toBe(0);
  });

  test('la fin d’un appel ne relance pas la story tant que la voix parle encore', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    let resumed = 0;
    mount({ paused: false, pause: () => paused++, resume: () => resumed++, coordinator });
    act(() => callStore.setState({ call: ringing() }));
    let endVoice = (): void => undefined;
    act(() => {
      endVoice = coordinator.interrupt();
    });
    act(() => callStore.setState({ call: null }));
    expect(resumed).toBe(0);
    act(() => endVoice());
    expect(paused).toBe(1);
    expect(resumed).toBe(1);
  });

  test('le lecteur de story est gelé par le coordinateur de l’application', () => {
    const source = readFileSync(new URL('../../routes/story.tsx', import.meta.url), 'utf8');

    expect(/\buseStoryFreezes\(\{ paused, pause, resume \}\)/.test(source)).toBe(true);
  });
});
