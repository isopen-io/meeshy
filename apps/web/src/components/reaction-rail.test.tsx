import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ReactionRailTiles } from './reaction-rail';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => {
  mounter.unmountAll();
  installHapticsDriver(null);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const rail = (onPick: (emoji: string) => void) =>
  mounter.mount(<ReactionRailTiles emojis={['👍', '🔥']} language="fr" activeIndex={0} itemRef={() => {}} onPick={onPick} onExpand={() => {}} />);

describe('le rail de réactions confirme le geste', () => {
  test('la réaction part dans le même tick que le toucher, avec une haptique légère, pendant que la tuile rebondit', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const picked: string[] = [];
    const host = await rail((emoji) => picked.push(emoji));
    const tile = host.querySelector<HTMLButtonElement>('[aria-label="🔥"]');
    const frames: Keyframe[][] = [];
    const original = tile?.animate.bind(tile);
    if (tile && original) tile.animate = (keyframes, options) => (frames.push(keyframes as Keyframe[]), original(keyframes, options));
    tile?.click();
    expect(cues).toEqual(['light']);
    expect(picked).toEqual(['🔥']);
    expect(frames.flat().map((frame) => frame.transform)).toEqual(['scale(1)', 'scale(1.3)', 'scale(1)']);
  });

  test('deux touchers pendant le rebond ne rendent la réaction qu’une fois', async () => {
    const picked: string[] = [];
    const host = await rail((emoji) => picked.push(emoji));
    const tile = host.querySelector<HTMLButtonElement>('[aria-label="🔥"]');
    tile?.click();
    tile?.click();
    expect(picked).toEqual(['🔥']);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });
    expect(picked).toEqual(['🔥']);
  });
});
