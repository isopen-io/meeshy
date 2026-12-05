import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { HOLD_THRESHOLD_MS } from '@/lib/stories/gesture';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useStoryGestures } from './use-story-gestures';

/**
 * L'APPUI LONG N'EST PAS UN GLISSÉ (#11198) — le doigt qui part à
 * l'horizontale tourne le cube : il ne doit pas, 450 ms plus tard, figer la
 * story et masquer le chrome au milieu de la rotation. Le doigt POSÉ, lui,
 * met toujours en pause.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | undefined;
let root: Root | undefined;

afterEach(async () => {
  if (root !== undefined) await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

const noop = () => undefined;

function Stage({ journal, paused = false }: { readonly journal: string[]; readonly paused?: boolean }) {
  const gestures = useStoryGestures({
    paused,
    pause: () => journal.push('pause'),
    resume: () => journal.push('resume'),
    advance: (direction) => journal.push(direction),
    setChromeHidden: (hidden) => journal.push(hidden ? 'chrome-hidden' : 'chrome-shown'),
    onHoldPause: () => journal.push('hold-pause'),
    layerOpen: false,
    swipe: { onPointerDown: noop, onPointerMove: noop, onPointerUp: noop, onPointerCancel: noop },
    dismissLayer: () => false,
  });
  return <div data-stage="" {...gestures} />;
}

async function mount(props: { readonly paused?: boolean } = {}): Promise<{ stage: HTMLElement; journal: string[] }> {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const journal: string[] = [];
  await act(async () => root?.render(<Stage journal={journal} {...props} />));
  const stage = container.querySelector<HTMLElement>('[data-stage]');
  if (stage === null) throw new Error('scène absente');
  stage.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 700 });
  return { stage, journal };
}

const pointer = (type: string, x: number, y: number) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', isPrimary: true });

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

describe('useStoryGestures — l’appui long et le glissé horizontal', () => {
  test('le doigt posé met en pause et masque le chrome', async () => {
    const { stage, journal } = await mount();
    await act(async () => stage.dispatchEvent(pointer('pointerdown', 200, 300)));
    await wait(HOLD_THRESHOLD_MS + 60);
    expect(journal).toEqual(['pause', 'chrome-hidden', 'hold-pause']);
    await act(async () => stage.dispatchEvent(pointer('pointerup', 200, 300)));
    expect(journal).toEqual(['pause', 'chrome-hidden', 'hold-pause']);
  });

  test('le doigt parti à l’horizontale ne déclenche jamais l’appui long', async () => {
    const { stage, journal } = await mount();
    await act(async () => stage.dispatchEvent(pointer('pointerdown', 200, 300)));
    await act(async () => stage.dispatchEvent(pointer('pointermove', 170, 302)));
    await wait(HOLD_THRESHOLD_MS + 60);
    expect(journal).toEqual([]);
    await act(async () => stage.dispatchEvent(pointer('pointerup', 120, 302)));
  });

  test('un doigt qui tremble dans la tolérance (24) reste un appui long', async () => {
    const { stage, journal } = await mount();
    await act(async () => stage.dispatchEvent(pointer('pointerdown', 200, 300)));
    await act(async () => stage.dispatchEvent(pointer('pointermove', 202, 320)));
    await wait(HOLD_THRESHOLD_MS + 60);
    expect(journal).toEqual(['pause', 'chrome-hidden', 'hold-pause']);
    await act(async () => stage.dispatchEvent(pointer('pointerup', 202, 320)));
  });

  /* #21966 : le glissé vertical est un GESTE (haut = plein écran, bas =
     sortie) — au-delà de la tolérance de l'appui long, il ne fige plus la
     story sous le doigt qui glisse lentement. */
  test('un glissé vertical au-delà de la tolérance n’est plus un appui long', async () => {
    const { stage, journal } = await mount();
    await act(async () => stage.dispatchEvent(pointer('pointerdown', 200, 300)));
    await act(async () => stage.dispatchEvent(pointer('pointermove', 202, 340)));
    await wait(HOLD_THRESHOLD_MS + 60);
    expect(journal).toEqual([]);
    await act(async () => stage.dispatchEvent(pointer('pointerup', 202, 340)));
  });
});

/* Directive porteur du 2026-12-05 (#21966) : l'appui long est une BASCULE,
   comme iOS — le relâchement ne relance pas, un second appui long relance. */
describe('useStoryGestures — la pause d’appui long est une bascule', () => {
  test('un second appui long, au centre, relance — et ne compte pas une pause', async () => {
    const { stage, journal } = await mount({ paused: true });
    await act(async () => stage.dispatchEvent(pointer('pointerdown', 200, 300)));
    await wait(HOLD_THRESHOLD_MS + 60);
    expect(journal).toEqual(['resume']);
    await act(async () => stage.dispatchEvent(pointer('pointerup', 200, 300)));
    expect(journal).toEqual(['resume']);
  });

  test('un toucher de bord pendant la pause relance, sans naviguer', async () => {
    const { stage, journal } = await mount({ paused: true });
    await act(async () => stage.dispatchEvent(pointer('pointerdown', 380, 300)));
    await act(async () => stage.dispatchEvent(pointer('pointerup', 380, 300)));
    expect(journal).toEqual(['resume']);
  });

  test('un appui TENU sur un bord pendant la pause relance au toucher et ne refige pas 450 ms plus tard', async () => {
    const { stage, journal } = await mount({ paused: true });
    await act(async () => stage.dispatchEvent(pointer('pointerdown', 380, 300)));
    await wait(HOLD_THRESHOLD_MS + 60);
    expect(journal).toEqual(['resume']);
    await act(async () => stage.dispatchEvent(pointer('pointerup', 380, 300)));
    expect(journal).toEqual(['resume']);
  });
});

describe('useStoryGestures — le double tap central', () => {
  test('la bascule pause par double tap rend un retour haptique moyen, comme iOS', async () => {
    const played: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => { played.push(name); return true; }, pattern: () => true });
    try {
      const { stage, journal } = await mount();
      stage.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 700 });
      const tap = async () => {
        await act(async () => stage.dispatchEvent(pointer('pointerdown', 200, 300)));
        await act(async () => stage.dispatchEvent(pointer('pointerup', 200, 300)));
      };
      await tap();
      await tap();
      expect(journal).toEqual(['pause']);
      expect(played).toEqual(['medium']);
    } finally {
      installHapticsDriver(null);
    }
  });
});
