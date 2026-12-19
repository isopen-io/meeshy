import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { SCENE_TRANSITION_MS, sceneTransitionKeyframes } from '@/lib/canvas/scene-transition';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useStoryOpening } from './use-story-opening';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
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

type Call = { readonly keyframes: readonly Keyframe[]; readonly options: KeyframeAnimationOptions | number | undefined };

function Scene({ storyId, opening, calls }: { readonly storyId: string; readonly opening: unknown; readonly calls: Call[] }) {
  const ref = useStoryOpening({ storyId, opening });
  const capture = (element: HTMLDivElement | null) => {
    if (element !== null) {
      element.animate = ((keyframes: Keyframe[], options?: KeyframeAnimationOptions | number) => {
        calls.push({ keyframes, options });
        return { cancel: () => undefined } as unknown as Animation;
      }) as HTMLElement['animate'];
    }
    ref(element);
  };
  return <div data-story-scene-yield="" ref={capture} />;
}

async function render(props: { readonly storyId: string; readonly opening: unknown }, calls: Call[]): Promise<void> {
  container ??= document.createElement('div');
  document.body.append(container);
  root ??= createRoot(container);
  await act(async () => root?.render(<Scene {...props} calls={calls} />));
}

describe('useStoryOpening — l’entrée choisie par l’auteur se joue à la lecture, comme iOS', () => {
  test('une story ouverte en « zoom » joue le zoom de l’ouverture sur la scène', async () => {
    const calls: Call[] = [];
    await render({ storyId: 's1', opening: { type: 'zoom' } }, calls);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.keyframes).toEqual([...sceneTransitionKeyframes('zoom', 'opening')]);
    expect(calls[0]?.options).toMatchObject({ duration: SCENE_TRANSITION_MS });
  });

  test('sans entrée choisie, rien ne se joue : le fondu par défaut reste seul', async () => {
    const calls: Call[] = [];
    await render({ storyId: 's1', opening: undefined }, calls);
    expect(calls).toEqual([]);
  });

  test('l’entrée rejoue à chaque nouvelle story, jamais à un simple nouveau rendu', async () => {
    const calls: Call[] = [];
    await render({ storyId: 's1', opening: { type: 'fade' } }, calls);
    await render({ storyId: 's1', opening: { type: 'fade' } }, calls);
    await render({ storyId: 's2', opening: { type: 'slide' } }, calls);
    expect(calls.map((call) => call.keyframes)).toEqual([[...sceneTransitionKeyframes('fade', 'opening')], [...sceneTransitionKeyframes('slide', 'opening')]]);
  });

  test('sous « Réduire les animations », seul un fondu court se joue', async () => {
    const previous = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    try {
      const calls: Call[] = [];
      await render({ storyId: 's1', opening: { type: 'zoom' } }, calls);
      expect(calls[0]?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
      expect((calls[0]?.options as KeyframeAnimationOptions).duration).toBeLessThan(SCENE_TRANSITION_MS);
    } finally {
      window.matchMedia = previous;
    }
  });
});
