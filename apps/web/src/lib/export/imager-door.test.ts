import { describe, expect, test } from 'bun:test';

import { createMediaCoordinator } from '@/lib/view/media-coordinator';

import { createImagerPreload } from '@/components/imager-wand';

import { silencePlayback } from './imager-door';

const player = (options: { readonly paused?: boolean; readonly live?: boolean } = {}) => {
  const state = { paused: options.paused ?? false, pauses: 0 };
  return {
    get paused() {
      return state.paused;
    },
    srcObject: options.live === true ? {} : null,
    pause: () => {
      state.paused = true;
      state.pauses += 1;
    },
    pauses: () => state.pauses,
  };
};

describe('silencePlayback — ouvrir Imager fait taire ce qui joue', () => {
  test('le média actif et tout lecteur de la page se mettent en pause ; un appel en direct continue', () => {
    const coordinator = createMediaCoordinator();
    const active = { pauses: 0 };
    coordinator.claim('vocal', () => (active.pauses += 1));
    const playing = player();
    const quiet = player({ paused: true });
    const call = player({ live: true });
    silencePlayback(coordinator, () => [playing, quiet, call]);
    expect([active.pauses, playing.pauses(), quiet.pauses(), call.pauses()]).toEqual([1, 1, 0, 0]);
    expect(coordinator.active()).toBeNull();
  });

  test('tant qu’Imager est ouvert, une story reste figée ; à la fermeture, elle seule repart', () => {
    const coordinator = createMediaCoordinator();
    const resumed = { count: 0 };
    coordinator.claim('vocal', () => undefined, () => (resumed.count += 1));
    const end = silencePlayback(coordinator, () => []);
    expect(coordinator.interrupted()).toBe(true);
    end();
    expect(coordinator.interrupted()).toBe(false);
    expect(resumed.count).toBe(0);
  });
});

describe('createImagerPreload — l’atelier se charge au doigt posé', () => {
  test('une seule fois, et de nouveau après un échec', async () => {
    const calls = { count: 0 };
    const preload = createImagerPreload(async () => {
      calls.count += 1;
      if (calls.count === 1) throw new Error('hors ligne');
    });
    preload();
    preload();
    expect(calls.count).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    preload();
    preload();
    expect(calls.count).toBe(2);
  });
});
