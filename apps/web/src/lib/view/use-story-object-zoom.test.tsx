import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { parseCanvasDocument } from '@/lib/canvas/document';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useStoryObjectZoom, type StoryObjectZoom } from './use-story-object-zoom';

/** La loupe grossit un DESSIN ; un lien, une publication ou un lieu posés s'ouvrent, ils ne se grossissent pas (#25082). */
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

const opensOn = (payload: Record<string, unknown>, drawn = false): { readonly opened: boolean; readonly paused: number } => {
  const document = parseCanvasDocument({ v: 3, scenes: [{ id: 's1', objects: [{ id: 'k1', kind: 'sticker', anchor: { t: 'free', x: 0.5, y: 0.5 }, plane: 'fg', z: 1, transform: { scale: 1, rotation: 0, opacity: 1 }, payload }] }] });
  let paused = 0;
  let zoom: StoryObjectZoom | undefined;
  function Reader() {
    zoom = useStoryObjectZoom({ storyId: 'st1', document, paused: false, pause: () => (paused += 1), resume: () => {} });
    return null;
  }
  const scene = window.document.createElement('div');
  const painted = window.document.createElement('span');
  painted.dataset.sceneObject = 'sticker';
  painted.dataset.sceneObjectId = 'k1';
  if (drawn) painted.dataset.sceneObjectDrawn = '';
  painted.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
  scene.append(painted);
  const root = createRoot(window.document.createElement('div'));
  act(() => root.render(<Reader />));
  let opened = false;
  act(() => {
    opened = zoom?.openAt({ root: scene, point: { x: 50, y: 50 } }) ?? false;
  });
  act(() => root.unmount());
  return { opened, paused };
};

describe('useStoryObjectZoom', () => {
  test('un sticker ordinaire s’ouvre dans la loupe', () => {
    expect(opensOn({ emoji: '🔥' })).toEqual({ opened: true, paused: 1 });
  });

  test('un lien et un lieu posés n’ouvrent pas la loupe, et la story continue', () => {
    expect(opensOn({ emoji: '🔗', templateId: 'link.pill', slots: { linkUrl: 'https://exemple.fr', linkHost: 'exemple.fr' } }, true)).toEqual({ opened: false, paused: 0 });
    expect(opensOn({ emoji: '📍', templateId: 'location.card', slots: { placeName: 'Café' } }, true)).toEqual({ opened: false, paused: 0 });
  });
});
