import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { CAPTURED_VIDEO_MAX_MS } from '@meeshy/shared/types/capture-limits';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { CameraEngine } from '@/lib/stories/studio-camera-engine';
import type { CaptureClock } from '@/lib/view/capture-countdown';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StudioCamera } from './story-compose-camera';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

function filmingEngine() {
  const journal: string[] = [];
  const engine: CameraEngine = {
    open: async () => ({ ok: true, stream: new MediaStream(), torch: false, zoom: { mode: 'preview', min: 1, max: 1, step: 0 } }),
    live: async () => undefined,
    lit: async () => undefined,
    setTorch: async () => undefined,
    photo: async () => new File(['jpg'], 'photo.jpg', { type: 'image/jpeg' }),
    setZoom: async () => undefined,
    startRecording: () => {
      journal.push('record');
    },
    stopRecording: async () => {
      journal.push('stop');
      return new File(['mp4'], 'video.mp4', { type: 'video/mp4' });
    },
    release: () => undefined,
    maxBrightness: async () => null,
  };
  return { engine, journal };
}

function manualClock() {
  const state: { ms: number; callback: (() => void) | null } = { ms: 0, callback: null };
  const clock: CaptureClock = {
    now: () => state.ms,
    interval: (callback) => {
      state.callback = callback;
      return () => {
        state.callback = null;
      };
    },
  };
  const advanceTo = async (ms: number) => {
    state.ms = ms;
    await act(async () => {
      state.callback?.();
      await Promise.resolve();
    });
  };
  return { clock, advanceTo };
}

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function filming(maxFilmMs?: number) {
  const { engine, journal } = filmingEngine();
  const { clock, advanceTo } = manualClock();
  const taken: File[] = [];
  const assembled: number[] = [];
  const host = await mounter.mount(
    <StudioCamera
      lang="fr"
      kind="REEL"
      intent="arm"
      holding={false}
      flash={false}
      onFlash={() => undefined}
      engine={engine}
      clock={clock}
      assemble={async (files) => {
        assembled.push(files.length);
        return new File(['mp4'], 'film.mp4', { type: 'video/mp4' });
      }}
      {...(maxFilmMs === undefined ? {} : { maxFilmMs })}
      onTake={(file) => taken.push(file)}
      onClose={() => undefined}
    />,
  );
  await settle();
  await act(async () => host.querySelector<HTMLButtonElement>('[data-story-camera-shutter]')?.click());
  await settle();
  const shutter = async () => {
    await act(async () => host.querySelector<HTMLButtonElement>('[data-story-camera-shutter]')?.click());
    await settle();
  };
  return { host, journal, taken, assembled, advanceTo, shutter };
}

describe('la caméra du fil s’arrête seule à 5:00 (#21184)', () => {
  test('au plafond, le film s’arrête et la prise est rendue', async () => {
    const take = await filming(CAPTURED_VIDEO_MAX_MS);
    await take.advanceTo(299_000);
    expect(take.journal).not.toContain('stop');
    await take.advanceTo(300_000);
    await settle();
    expect(take.journal).toContain('stop');
    expect(take.taken.map((file) => file.type)).toEqual(['video/mp4']);
  });

  test('à 4:52 : « encore 8 s » sur l’état du film', async () => {
    const take = await filming(CAPTURED_VIDEO_MAX_MS);
    await take.advanceTo(280_000);
    expect(take.host.querySelector('[data-story-camera-countdown]')).toBeNull();
    await take.advanceTo(292_000);
    expect(take.host.querySelector('[data-story-camera-countdown]')?.textContent).toBe('encore 8 s');
  });

  test('les segments se cumulent : 3:20 puis 1:40 font 5:00, le second s’arrête seul et le film assemblé est rendu', async () => {
    const take = await filming(CAPTURED_VIDEO_MAX_MS);
    await take.advanceTo(200_000);
    await take.shutter();
    expect(take.taken).toEqual([]);
    await take.shutter();
    await take.advanceTo(200_000 + 92_000);
    expect(take.host.querySelector('[data-story-camera-countdown]')?.textContent).toBe('encore 8 s');
    await take.advanceTo(200_000 + 100_000);
    await settle();
    expect(take.journal).toEqual(['record', 'stop', 'record', 'stop']);
    expect(take.assembled).toEqual([2]);
    expect(take.taken.map((file) => file.name)).toEqual(['film.mp4']);
  });

  test('sans plafond (story, réel), le film ne s’arrête jamais seul', async () => {
    const take = await filming();
    await take.advanceTo(600_000);
    await settle();
    expect(take.journal).not.toContain('stop');
    expect(take.host.querySelector('[data-story-camera-countdown]')).toBeNull();
  });
});
