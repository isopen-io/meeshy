import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { FrameRef } from '@meeshy/shared/utils/game/glory-frames';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { PhotoEnv } from './env';
import { useGloryChoice, type GloryChoiceState } from './use-glory-choice';
import type { GloryOffer, GloryOfferTile } from './glory-choice';
import type { GloryStep, GloryTexts } from './glory/glory-scene';

/**
 * #22338 — l'effet `gloryWarm` (lignes 122-134) est le seul des trois effets
 * de ce hook sans garde locale : ses voisins (`gloryOffer`, scène) portent
 * `live`. Un chargement résolu après le démontage pose `setLived` /
 * `setWarmed` sur un écran parti. Le cas monté sous StrictMode prouve que
 * l'arrivée rend la tuile `ready`.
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
  act(() => {
    root.unmount();
  });
  container.remove();
});

const ref: FrameRef = { pack: 'afrique', frameId: 'savane.ambassadeur-2' };
const step: GloryStep = { stepId: 'ambassadeur-2', atmosphere: null, lastChosen: null };
const texts: GloryTexts = { kicker: null, title: null, date: null, message: null, 'plate.1': null };

const tile: GloryOfferTile = {
  ref,
  name: 'Acacia',
  usage: 'Rang Ambassadeur II uniquement',
  thumb: { src: '0123456789abcdef.webp', bytes: 1, sha256: '0'.repeat(64) },
  poses: ['perches'],
  defaultPose: 'perches',
  squareSimple: false,
  message: false,
  ready: false,
  missingBytes: 12,
};

const offer: GloryOffer = { tiles: [tile], preselected: ref };

function deferredWarm(): { readonly promise: Promise<boolean>; readonly resolve: (value: boolean) => void } {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function envWith(warm: ReturnType<typeof deferredWarm>): PhotoEnv {
  return {
    gloryOffer: async () => offer,
    glory: async () => null,
    gloryWarm: async (_frame: FrameRef) => warm.promise,
  } as unknown as PhotoEnv;
}

function mountChoice(env: PhotoEnv, strict: boolean): { readonly current: () => GloryChoiceState } {
  let latest: GloryChoiceState | null = null;
  function Probe() {
    latest = useGloryChoice({ env, step, texts, epoch: 1 });
    return null;
  }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(strict ? <StrictMode>{<Probe />}</StrictMode> : <Probe />);
  });
  return {
    current: () => {
      if (latest === null) throw new Error('sonde non montée');
      return latest;
    },
  };
}

async function flushUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 20 && !predicate(); attempt += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('useGloryChoice — chargement résolu après démontage (#22338)', () => {
  test('sous StrictMode, l’arrivée du cadre rend sa tuile ready', async () => {
    const warm = deferredWarm();
    const probe = mountChoice(envWith(warm), true);
    await flushUntil(() => probe.current().presence(ref) === 'loading');
    expect(probe.current().presence(ref)).toBe('loading');
    warm.resolve(true);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(probe.current().presence(ref)).toBe('ready');
  });

  test('un chargement résolu après le démontage ne programme AUCUN rendu, même sans window', async () => {
    const warm = deferredWarm();
    const probe = mountChoice(envWith(warm), false);
    await flushUntil(() => probe.current().presence(ref) === 'loading');
    expect(probe.current().presence(ref)).toBe('loading');
    act(() => {
      root.unmount();
    });
    const realWindow = globalThis.window;
    delete (globalThis as { window?: unknown }).window;
    try {
      warm.resolve(true);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      (globalThis as { window?: unknown }).window = realWindow;
    }
    expect(probe.current().presence(ref)).toBe('loading');
  });
});
