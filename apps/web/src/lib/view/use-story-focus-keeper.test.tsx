import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StoryActionRail } from '@/components/story-action-rail';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { StoryPlaybackStory } from '@/lib/stories/playback';

import { useStoryActionRail } from './use-story-action-rail';
import { useStoryFocusKeeper } from './use-story-focus-keeper';

/**
 * **LA STORY PASSE, LE FOCUS RESTE** (#25828) — iOS garde le rail d'une story
 * à l'autre (`StoryActionSidebarView` n'est pas réidentifié par story,
 * `StoryViewerView+Canvas+Layers.swift`), donc VoiceOver reste sur le bouton
 * qu'il lisait quand la story avance d'elle-même. Le web démontait le rail une
 * image au changement de story (le gel suivait d'un effet), et le focus
 * tombait sur la page.
 */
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

const mounted: { root: Root | null; container: HTMLDivElement | null } = { root: null, container: null };

afterEach(() => {
  const { root, container } = mounted;
  if (root !== null) act(() => root.unmount());
  container?.remove();
  mounted.root = null;
  mounted.container = null;
});

const storyOf = (id: string, commentCount = 0): StoryPlaybackStory => ({ id, createdAt: '2026-12-22T08:00:00.000Z', commentCount });

const NOOP = () => undefined;
const NO_HANDLERS = {};
const NO_FORWARD = {};
const NO_TRANSLATIONS = { available: false, onOpen: NOOP };

function Reader({ story }: { readonly story: StoryPlaybackStory }) {
  const rail = useStoryActionRail({
    story,
    isOwnStory: false,
    visitor: false,
    showsSound: false,
    toggleSound: NOOP,
    announce: NOOP,
    language: 'fr',
    openComments: NOOP,
    ownerHandlers: NO_HANDLERS,
    forwardHandlers: NO_FORWARD,
    translations: NO_TRANSLATIONS,
  });
  const keeper = useStoryFocusKeeper();
  return (
    <div ref={keeper} tabIndex={-1} data-reader="">
      <p data-scene={story.id}>{story.id}</p>
      {rail.shown && rail.frozen !== null ? <StoryActionRail plan={rail.frozen.plan} language="fr" handlers={rail.handlers} /> : null}
    </div>
  );
}

function render(story: StoryPlaybackStory): HTMLDivElement {
  const container = mounted.container ?? window.document.body.appendChild(window.document.createElement('div'));
  const root = mounted.root ?? createRoot(container);
  mounted.container = container;
  mounted.root = root;
  act(() => root.render(<Reader story={story} />));
  return container;
}

const settle = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe('la story passe, le focus reste dans le lecteur (#25828)', () => {
  test('le rail ne quitte jamais le DOM au changement de story', () => {
    const container = render(storyOf('st-a'));
    const before = container.querySelector('[data-story-action-rail]');
    expect(before).not.toBeNull();
    render(storyOf('st-b'));
    expect(container.querySelector('[data-story-action-rail]')).toBe(before);
  });

  test("le bouton focalisé garde le focus quand la story suivante porte la même action", async () => {
    const container = render(storyOf('st-a'));
    container.querySelector<HTMLElement>('[data-story-action="react"] button, button[data-story-action="react"]')?.focus();
    expect(window.document.activeElement?.closest('[data-story-action]')?.getAttribute('data-story-action')).toBe('react');
    render(storyOf('st-b'));
    await settle();
    expect(container.querySelector('[data-scene]')?.getAttribute('data-scene')).toBe('st-b');
    expect(window.document.activeElement?.closest('[data-story-action]')?.getAttribute('data-story-action')).toBe('react');
  });

  test("l'action absente de la story suivante rend le focus au LECTEUR, jamais à la page", async () => {
    const container = render(storyOf('st-a', 3));
    container.querySelector<HTMLElement>('[data-story-action="comments"] button, button[data-story-action="comments"]')?.focus();
    expect(window.document.activeElement?.closest('[data-story-action]')?.getAttribute('data-story-action')).toBe('comments');
    render(storyOf('st-b', 0));
    await settle();
    expect(container.querySelector('[data-story-action="comments"]')).toBeNull();
    expect(window.document.activeElement).toBe(container.querySelector('[data-reader]'));
  });
});
