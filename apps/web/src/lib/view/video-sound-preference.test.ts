import { describe, expect, test } from 'bun:test';

import { createVideoSoundPreference } from './video-sound-preference';

describe('La préférence de son des vidéos', () => {
  test('le son est ouvert au départ', () => {
    expect(createVideoSoundPreference().muted()).toBe(false);
  });

  test('un changement prévient les abonnés une fois, une valeur identique ne prévient personne', () => {
    const sound = createVideoSoundPreference();
    const seen: boolean[] = [];
    const stop = sound.subscribe(() => seen.push(sound.muted()));
    sound.setMuted(true);
    sound.setMuted(true);
    expect(seen).toEqual([true]);
    stop();
    sound.setMuted(false);
    expect(seen).toEqual([true]);
    expect(sound.muted()).toBe(false);
  });
});
