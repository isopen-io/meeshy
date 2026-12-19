import { readFileSync } from 'node:fs';

import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callStore } from '@/lib/calls/call-store';
import { baseCall } from '@/lib/calls/engine-session';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useStoryMediaClaim } from './story-media-claim';
import { useInterruptionsFreezeStory } from './use-interruptions-freeze-story';

/**
 * UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY (#8727, #21129, jumelles de
 * `PlaybackInterruption` iOS) — la minuterie s'arrête au début, reprend EN
 * PLACE à la fin ; une pause voulue survit.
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

describe('useInterruptionsFreezeStory — un appel', () => {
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

const counters = () => {
  const counts = { paused: 0, resumed: 0 };
  return { counts, pause: () => void counts.paused++, resume: () => void counts.resumed++ };
};

describe('useInterruptionsFreezeStory — la voix d’un talkie reçu (#21129)', () => {
  test('la story se fige pendant la voix et repart à la fin', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });

    let end: () => void = () => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    expect(counts).toEqual({ paused: 1, resumed: 0 });

    act(() => end());
    expect(counts).toEqual({ paused: 1, resumed: 1 });
  });

  test('une story ouverte pendant la voix s’ouvre figée', () => {
    const coordinator = createMediaCoordinator();
    const end = coordinator.interrupt();
    const { counts, pause, resume } = counters();

    mount({ paused: false, pause, resume, coordinator });
    expect(counts.paused).toBe(1);

    act(() => end());
    expect(counts.resumed).toBe(1);
  });

  test('une pause voulue survit à la voix', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: true, pause, resume, coordinator });

    act(() => coordinator.interrupt()());
    expect(counts).toEqual({ paused: 0, resumed: 0 });
  });

  test('un appel qui commence pendant la voix garde la story figée quand la voix s’arrête', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mount({ paused: false, pause, resume, coordinator });

    let end: () => void = () => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => callStore.setState({ call: ringing() }));
    act(() => end());
    expect(counts).toEqual({ paused: 1, resumed: 0 });

    act(() => callStore.setState({ call: null }));
    expect(counts).toEqual({ paused: 1, resumed: 1 });
  });

  test('le lecteur de story branche le gel sur les deux interruptions', () => {
    const source = readFileSync(new URL('../../routes/story.tsx', import.meta.url), 'utf8');

    expect(/\buseInterruptionsFreezeStory\(\{ paused, pause, resume \}\)/.test(source)).toBe(true);
  });
});

/* La story réelle bascule `paused` : ce harnais aussi, pour qu'une reprise d'un instant entre deux causes se voie. */
function LiveHarness({ paused: initial, pause, resume, coordinator }: Props & { readonly coordinator: MediaCoordinator }) {
  const [paused, setPaused] = useState(initial);
  useInterruptionsFreezeStory({
    paused,
    pause: () => {
      pause();
      setPaused(true);
    },
    resume: () => {
      resume();
      setPaused(false);
    },
    coordinator,
  });
  return null;
}

function mountLive(props: Props & { readonly coordinator: MediaCoordinator }): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<LiveHarness {...props} />));
}

describe('useInterruptionsFreezeStory — les causes se relaient sans relancer la story (#21129)', () => {
  test('un appel qui se termine PENDANT la voix ne relance pas la story, même un instant', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mountLive({ paused: false, pause, resume, coordinator });
    act(() => callStore.setState({ call: ringing() }));
    let end = (): void => undefined;
    act(() => {
      end = coordinator.interrupt();
    });
    act(() => callStore.setState({ call: null }));
    expect(counts).toEqual({ paused: 1, resumed: 0 });
    act(() => end());
    expect(counts).toEqual({ paused: 1, resumed: 1 });
  });

  test('deux voix qui se chevauchent : la story ne repart qu’à la fin de la dernière', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mountLive({ paused: false, pause, resume, coordinator });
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
});

/* Le lecteur réel monte les DEUX hooks sur le même coordinateur : la réclamation de la story, puis le gel. */
function StoryHarness(props: Props & { readonly coordinator: MediaCoordinator }) {
  useStoryMediaClaim(props.coordinator);
  useInterruptionsFreezeStory(props);
  return null;
}

function mountStory(props: Props & { readonly coordinator: MediaCoordinator }): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<StoryHarness {...props} />));
}

describe('useInterruptionsFreezeStory — un média lancé PAR-DESSUS la story la fige (#24148)', () => {
  test('le vocal d’un commentaire fige la story ; sa pause la fait repartir en place', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mountStory({ paused: false, pause, resume, coordinator });
    expect(counts).toEqual({ paused: 0, resumed: 0 });

    act(() => coordinator.claim('native#comment-voice', () => undefined));
    expect(counts).toEqual({ paused: 1, resumed: 0 });

    act(() => coordinator.release('native#comment-voice'));
    expect(counts).toEqual({ paused: 1, resumed: 1 });
  });

  test('passer d’un vocal à un autre garde la story figée', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mountStory({ paused: false, pause, resume, coordinator });

    act(() => coordinator.claim('native#first', () => undefined));
    act(() => coordinator.claim('native#second', () => undefined));
    expect(counts).toEqual({ paused: 1, resumed: 0 });

    act(() => coordinator.release('native#second'));
    expect(counts).toEqual({ paused: 1, resumed: 1 });
  });

  test('une pause voulue survit au vocal', () => {
    const coordinator = createMediaCoordinator();
    const { counts, pause, resume } = counters();
    mountStory({ paused: true, pause, resume, coordinator });

    act(() => coordinator.claim('native#comment-voice', () => undefined));
    act(() => coordinator.release('native#comment-voice'));
    expect(counts).toEqual({ paused: 0, resumed: 0 });
  });
});
