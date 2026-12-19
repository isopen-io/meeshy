import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { coordinateNativeMedia } from './native-media-coordination';
import { useMediaPlayback, type MediaPlayback } from './use-media-playback';

/**
 * **UN VOCAL, UNE VIDÉO OU UN LECTEUR NATIF SE TAIT PENDANT LA VOIX D'UN TALKIE, PUIS REPREND** (#18822) — les
 * lecteurs de l'app remettent au coordinateur de quoi reprendre (`claim(id, pause, resume)`). Une pause choisie par
 * l'utilisateur, elle, reste une pause.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const roots: Root[] = [];

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  document.body.innerHTML = '';
});

function Harness({ coordinator, onReady }: { readonly coordinator: MediaCoordinator; readonly onReady: (playback: MediaPlayback) => void }) {
  const playback = useMediaPlayback({ attachmentId: 'vocal', coordinator });
  onReady(playback);
  return <audio ref={playback.bind} data-status={playback.status} />;
}

function stubbed(element: HTMLMediaElement): { readonly calls: { play: number; pause: number } } {
  const calls = { play: 0, pause: 0 };
  element.play = () => {
    calls.play += 1;
    element.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
  element.pause = () => {
    calls.pause += 1;
    element.dispatchEvent(new Event('pause'));
  };
  return { calls };
}

async function playingVocal(coordinator: MediaCoordinator) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  let playback!: MediaPlayback;
  act(() => root.render(<Harness coordinator={coordinator} onReady={(next) => (playback = next)} />));
  const element = container.querySelector('audio')!;
  const { calls } = stubbed(element);
  await act(async () => {
    playback.toggle();
    await Promise.resolve();
  });
  return { element, container, calls, playback: () => playback };
}

describe('useMediaPlayback pendant la voix d’un talkie', () => {
  test('le vocal se met en pause à l’arrivée de la voix et reprend à sa fin, exclusif de nouveau', async () => {
    const coordinator = createMediaCoordinator();
    const { element, calls } = await playingVocal(coordinator);
    let end!: () => void;
    await act(async () => {
      end = coordinator.interrupt();
    });
    expect(calls.pause).toBe(1);
    expect(element.getAttribute('data-status')).toBe('paused');
    await act(async () => {
      end();
      await Promise.resolve();
    });
    expect(calls.play).toBe(2);
    expect(element.getAttribute('data-status')).toBe('playing');
    expect(coordinator.active()).not.toBeNull();
  });

  test('un vocal mis en pause par l’utilisateur AVANT la voix ne reprend pas après', async () => {
    const coordinator = createMediaCoordinator();
    const { calls, playback } = await playingVocal(coordinator);
    await act(async () => playback().toggle());
    await act(async () => coordinator.interrupt()());
    expect(calls.play).toBe(1);
  });

  test('un vocal retiré de la page pendant la voix ne reprend pas dans le vide', async () => {
    const coordinator = createMediaCoordinator();
    const { container, calls } = await playingVocal(coordinator);
    let end!: () => void;
    await act(async () => {
      end = coordinator.interrupt();
    });
    container.remove();
    await act(async () => end());
    expect(calls.play).toBe(1);
  });
});

describe('coordinateNativeMedia pendant la voix d’un talkie', () => {
  test('le lecteur natif se met en pause puis reprend', () => {
    const coordinator = createMediaCoordinator();
    const element = document.createElement('video');
    document.body.appendChild(element);
    const { calls } = stubbed(element);
    coordinateNativeMedia(element, coordinator);
    element.dispatchEvent(new Event('play'));
    const end = coordinator.interrupt();
    expect(calls.pause).toBe(1);
    end();
    expect(calls.play).toBe(1);
    expect(coordinator.active()).not.toBeNull();
  });
});
