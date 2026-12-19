import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createMediaCoordinator } from './media-coordinator';
import { muteDuringInterruptions } from './interruption-mute';

/**
 * **UNE SÉANCE « ENSEMBLE » SE TAIT PENDANT LA VOIX D'UN TALKIE, SANS S'ARRÊTER** (#18822, jumelle de
 * `TogetherAVSurface.silenceDuringInterruptions` iOS) : la mettre en pause enverrait la pause chez l'autre. Elle reste
 * à l'heure de la séance, muette, et retrouve le son à la fin — celui qu'elle avait.
 */

beforeAll(() => ensureHappyDomRegistered());
afterAll(async () => releaseHappyDomIfRegistered());

describe('muteDuringInterruptions', () => {
  test('la séance devient muette pendant la voix, sans pause, et retrouve son son à la fin', () => {
    const coordinator = createMediaCoordinator();
    const element = document.createElement('video');
    let pauses = 0;
    element.pause = () => void (pauses += 1);
    muteDuringInterruptions(element, coordinator);
    const end = coordinator.interrupt();
    expect(element.muted).toBe(true);
    end();
    expect(element.muted).toBe(false);
    expect(pauses).toBe(0);
  });

  test('une séance déjà muette le reste à la fin', () => {
    const coordinator = createMediaCoordinator();
    const element = document.createElement('audio');
    element.muted = true;
    muteDuringInterruptions(element, coordinator);
    coordinator.interrupt()();
    expect(element.muted).toBe(true);
  });

  test('une voix déjà en cours quand la séance s’ouvre la tait aussitôt ; le détachement rend le son', () => {
    const coordinator = createMediaCoordinator();
    const end = coordinator.interrupt();
    const element = document.createElement('audio');
    const detach = muteDuringInterruptions(element, coordinator);
    expect(element.muted).toBe(true);
    detach();
    expect(element.muted).toBe(false);
    end();
    expect(element.muted).toBe(false);
  });
});
