import { describe, expect, test } from 'bun:test';

import { createMediaCoordinator } from './media-coordinator';

/**
 * #24200 — le vocal d'un commentaire joue PAR-DESSUS la vidéo qu'il recouvre
 * (post, réel) : elle se met en pause, puis REPREND quand le vocal se tait —
 * jumelle de `MediaUnderVoiceHold` iOS (#24148). Un `claim` ordinaire, lui,
 * arrête ce qui jouait pour de bon.
 */
function tracked() {
  const calls = { pause: 0, resume: 0 };
  return { calls, pause: () => void (calls.pause += 1), resume: () => void (calls.resume += 1) };
}

describe('claimOver — un média qui joue par-dessus rend la main à ce qu’il recouvre', () => {
  test('la vidéo se met en pause, puis reprend quand le vocal la relâche', () => {
    const coordinator = createMediaCoordinator();
    const video = tracked();
    coordinator.claim('video', video.pause, video.resume);
    coordinator.claimOver('vocal', () => undefined);
    expect(video.calls).toEqual({ pause: 1, resume: 0 });
    expect(coordinator.active()).toBe('vocal');

    coordinator.release('vocal');
    expect(video.calls).toEqual({ pause: 1, resume: 1 });
  });

  test('un média recouvert SANS rappel de reprise retrouve son exclusivité (la story se dégèle)', () => {
    const coordinator = createMediaCoordinator();
    coordinator.claim('story-viewer#1', () => undefined);
    coordinator.claimOver('vocal', () => undefined);
    coordinator.release('vocal');
    expect(coordinator.active()).toBe('story-viewer#1');
  });

  test('un claim ORDINAIRE n’a rien à rendre : la vidéo reste arrêtée', () => {
    const coordinator = createMediaCoordinator();
    const video = tracked();
    coordinator.claim('video', video.pause, video.resume);
    coordinator.claim('vocal', () => undefined);
    coordinator.release('vocal');
    expect(video.calls.resume).toBe(0);
    expect(coordinator.active()).toBeNull();
  });

  test('un autre média lancé pendant le vocal fait oublier la vidéo recouverte', () => {
    const coordinator = createMediaCoordinator();
    const video = tracked();
    coordinator.claim('video', video.pause, video.resume);
    coordinator.claimOver('vocal', () => undefined);
    coordinator.claim('autre', () => undefined);
    coordinator.release('autre');
    expect(video.calls.resume).toBe(0);
  });

  test('passer d’un vocal de commentaire à un autre garde la vidéo recouverte', () => {
    const coordinator = createMediaCoordinator();
    const video = tracked();
    coordinator.claim('video', video.pause, video.resume);
    coordinator.claimOver('vocal-1', () => undefined);
    coordinator.claimOver('vocal-2', () => undefined);
    coordinator.release('vocal-2');
    expect(video.calls).toEqual({ pause: 1, resume: 1 });
  });

  test('relâcher un vocal déjà remplacé ne réveille rien', () => {
    const coordinator = createMediaCoordinator();
    const video = tracked();
    coordinator.claim('video', video.pause, video.resume);
    coordinator.claimOver('vocal-1', () => undefined);
    coordinator.claimOver('vocal-2', () => undefined);
    coordinator.release('vocal-1');
    expect(video.calls.resume).toBe(0);
    expect(coordinator.active()).toBe('vocal-2');
  });

  test('sans rien dessous, le vocal se relâche comme un claim ordinaire', () => {
    const coordinator = createMediaCoordinator();
    coordinator.claimOver('vocal', () => undefined);
    coordinator.release('vocal');
    expect(coordinator.active()).toBeNull();
  });
});
