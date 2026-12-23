import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator } from './media-coordinator';
import { coordinateNativeMedia } from './native-media-coordination';

beforeAll(() => {
  ensureHappyDomRegistered();
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const nativeVideo = (): { readonly element: HTMLVideoElement; readonly pauses: () => number } => {
  const element = document.createElement('video');
  let pauses = 0;
  element.pause = () => {
    pauses += 1;
    element.dispatchEvent(new Event('pause'));
  };
  return { element, pauses: () => pauses };
};

describe('coordinateNativeMedia — un lecteur aux contrôles natifs ne joue pas par-dessus un autre (#9575)', () => {
  test('sa lecture met en pause le média qui jouait', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    coordinator.claim('tuile', () => {
      paused += 1;
    });
    const { element } = nativeVideo();
    coordinateNativeMedia(element, coordinator);

    element.dispatchEvent(new Event('play'));

    expect(paused).toBe(1);
  });

  test('un autre média qui démarre le met en pause', () => {
    const coordinator = createMediaCoordinator();
    const { element, pauses } = nativeVideo();
    coordinateNativeMedia(element, coordinator);
    element.dispatchEvent(new Event('play'));

    coordinator.claim('visionneuse', () => {});

    expect(pauses()).toBe(1);
  });

  test('deux lecteurs natifs de la même source s’arbitrent entre eux', () => {
    const coordinator = createMediaCoordinator();
    const first = nativeVideo();
    const second = nativeVideo();
    first.element.src = 'https://cdn.meeshy.me/clip.mp4';
    second.element.src = 'https://cdn.meeshy.me/clip.mp4';
    coordinateNativeMedia(first.element, coordinator);
    coordinateNativeMedia(second.element, coordinator);

    first.element.dispatchEvent(new Event('play'));
    second.element.dispatchEvent(new Event('play'));

    expect(first.pauses()).toBe(1);
    expect(second.pauses()).toBe(0);
  });

  test('en pause ou terminé, il rend l’exclusivité', () => {
    const coordinator = createMediaCoordinator();
    const { element } = nativeVideo();
    coordinateNativeMedia(element, coordinator);

    element.dispatchEvent(new Event('play'));
    expect(coordinator.active()).not.toBeNull();
    element.dispatchEvent(new Event('pause'));
    expect(coordinator.active()).toBeNull();

    element.dispatchEvent(new Event('play'));
    element.dispatchEvent(new Event('ended'));
    expect(coordinator.active()).toBeNull();
  });

  test('entrer en image dans l’image met en pause le média qui jouait dans la page', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    coordinator.claim('tuile', () => {
      paused += 1;
    });
    const { element } = nativeVideo();
    coordinateNativeMedia(element, coordinator);

    element.dispatchEvent(new Event('enterpictureinpicture'));

    expect(paused).toBe(1);
  });

  test('lié deux fois (un rendu qui rappelle le ref), il ne réclame qu’une fois', () => {
    const coordinator = createMediaCoordinator();
    const { element, pauses } = nativeVideo();
    coordinateNativeMedia(element, coordinator);
    coordinateNativeMedia(element, coordinator);
    coordinateNativeMedia(null, coordinator);

    element.dispatchEvent(new Event('play'));

    expect(pauses()).toBe(0);
    expect(coordinator.active()).not.toBeNull();
  });
});

describe('coordinateNativeMedia { over } — le vocal d’un commentaire rend la main à la vidéo qu’il recouvre (#24200)', () => {
  test('la vidéo recouverte se met en pause, puis reprend à la fin du vocal', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    let resumed = 0;
    coordinator.claim('video-du-post', () => void (paused += 1), () => void (resumed += 1));
    const vocal = document.createElement('audio');
    coordinateNativeMedia(vocal, coordinator, { over: true });

    vocal.dispatchEvent(new Event('play'));
    expect({ paused, resumed }).toEqual({ paused: 1, resumed: 0 });

    vocal.dispatchEvent(new Event('ended'));
    expect({ paused, resumed }).toEqual({ paused: 1, resumed: 1 });
  });

  test('sans l’option, la vidéo reste arrêtée à la fin du vocal', () => {
    const coordinator = createMediaCoordinator();
    let resumed = 0;
    coordinator.claim('video-du-post', () => undefined, () => void (resumed += 1));
    const vocal = document.createElement('audio');
    coordinateNativeMedia(vocal, coordinator);

    vocal.dispatchEvent(new Event('play'));
    vocal.dispatchEvent(new Event('ended'));
    expect(resumed).toBe(0);
  });
});

describe('coordinateNativeMedia — un appel qui sonne baisse aussi le lecteur natif (#25901)', () => {
  test('en lecture, il baisse sous la sonnerie et retrouve son volume quand elle cesse', () => {
    const coordinator = createMediaCoordinator();
    const { element } = nativeVideo();
    element.volume = 1;
    coordinateNativeMedia(element, coordinator);
    element.dispatchEvent(new Event('play'));

    const release = coordinator.duck();
    expect(element.volume).toBeCloseTo(0.3);
    release();

    expect(element.volume).toBe(1);
  });

  test('lancé PENDANT la sonnerie, il démarre baissé', () => {
    const coordinator = createMediaCoordinator();
    const { element } = nativeVideo();
    element.volume = 1;
    coordinateNativeMedia(element, coordinator);
    const release = coordinator.duck();

    element.dispatchEvent(new Event('play'));

    expect(element.volume).toBeCloseTo(0.3);
    release();
    expect(element.volume).toBe(1);
  });

  test('en pause, il ne suit plus la baisse : rien ne le retient au coordinateur', () => {
    const coordinator = createMediaCoordinator();
    const { element } = nativeVideo();
    element.volume = 1;
    coordinateNativeMedia(element, coordinator);
    element.dispatchEvent(new Event('play'));
    element.dispatchEvent(new Event('pause'));

    const release = coordinator.duck();

    expect(element.volume).toBe(1);
    release();
  });
});
