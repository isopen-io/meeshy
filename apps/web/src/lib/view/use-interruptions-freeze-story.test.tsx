import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callStore } from '@/lib/calls/call-store';
import { baseCall } from '@/lib/calls/engine-session';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useInterruptionsFreezeStory } from './use-interruptions-freeze-story';

/**
 * UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY (#8727, #21129) — la minuterie
 * s'arrête au début de l'interruption, reprend EN PLACE à sa fin ; une pause
 * voulue survit ; deux interruptions qui se chevauchent ne reprennent qu'à la
 * fin de la dernière.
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

function counters() {
  const seen = { paused: 0, resumed: 0 };
  return { seen, pause: () => void seen.paused++, resume: () => void seen.resumed++ };
}

function interruptNow(coordinator: MediaCoordinator): () => void {
  const holder: { end: () => void } = { end: () => undefined };
  act(() => {
    holder.end = coordinator.interrupt();
  });
  return holder.end;
}

const ringing = () => baseCall({ conversationId: 'c1', media: 'audio', title: 'Grace', avatar: null, isGroup: false }, 'incoming', { kind: 'incoming' });

describe('useInterruptionsFreezeStory — un appel', () => {
  test('un appel qui arrive met la story en pause ; sa fin la reprend', () => {
    const { seen, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator: createMediaCoordinator() });
    act(() => callStore.setState({ call: ringing() }));
    expect(seen.paused).toBe(1);
    act(() => callStore.setState({ call: null }));
    expect(seen.resumed).toBe(1);
  });

  test('une pause VOULUE survit à l’appel — sa fin ne la reprend pas', () => {
    const { seen, pause, resume } = counters();
    mount({ paused: true, pause, resume, coordinator: createMediaCoordinator() });
    act(() => callStore.setState({ call: ringing() }));
    act(() => callStore.setState({ call: null }));
    expect(seen).toEqual({ paused: 0, resumed: 0 });
  });
});

describe('useInterruptionsFreezeStory — la voix d’un talkie (#21129)', () => {
  test('la voix reçue fige la story ; sa fin la fait repartir en place', () => {
    const coordinator = createMediaCoordinator();
    const { seen, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });
    const end = interruptNow(coordinator);
    expect(seen).toEqual({ paused: 1, resumed: 0 });
    act(() => end());
    expect(seen).toEqual({ paused: 1, resumed: 1 });
  });

  test('une story ouverte PENDANT la voix naît figée', () => {
    const coordinator = createMediaCoordinator();
    const end = coordinator.interrupt();
    const { seen, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });
    expect(seen.paused).toBe(1);
    act(() => end());
    expect(seen.resumed).toBe(1);
  });

  test('une pause VOULUE survit à la voix', () => {
    const coordinator = createMediaCoordinator();
    const { seen, pause, resume } = counters();
    mount({ paused: true, pause, resume, coordinator });
    const end = interruptNow(coordinator);
    act(() => end());
    expect(seen).toEqual({ paused: 0, resumed: 0 });
  });

  test('appel et voix qui se chevauchent : la story ne repart qu’à la fin du dernier', () => {
    const coordinator = createMediaCoordinator();
    const { seen, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });
    act(() => callStore.setState({ call: ringing() }));
    const end = interruptNow(coordinator);
    act(() => callStore.setState({ call: null }));
    expect(seen).toEqual({ paused: 1, resumed: 0 });
    act(() => end());
    expect(seen).toEqual({ paused: 1, resumed: 1 });
  });

  test('le démontage pendant la voix ne laisse aucun abonné', () => {
    const coordinator = createMediaCoordinator();
    const { seen, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });
    const end = interruptNow(coordinator);
    act(() => root.unmount());
    act(() => end());
    expect(seen.resumed).toBe(0);
  });
});
