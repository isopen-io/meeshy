import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { resolveStoryActionRailPlan, type StoryActionRailInputs } from '@/lib/stories/action-rail';
import { FEED_GLYPHS } from '@/components/glyphs-feed';

import { StoryActionRail, type StoryActionRailHandlers } from './story-action-rail';

/**
 * **LE MARQUE-PAGE AU RAIL DU LECTEUR DE STORIES (#22636)** — le même geste
 * qu'au fil et aux réels : même tracé (`FEED_GLYPHS.bookmark`, plein une fois
 * posé), l'état dit par `aria-pressed` sous un libellé CONSTANT, et un nom
 * distinct de « Enregistrer » (l'export sur l'appareil) — sur MA story les
 * deux boutons coexistent, et deux noms identiques n'en feraient qu'un pour
 * un lecteur d'écran.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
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

const inputs = (patch: Partial<StoryActionRailInputs> = {}): StoryActionRailInputs => ({
  storyId: 'st-1',
  isOwnStory: false,
  canReply: true,
  hasAudibleSound: false,
  commentCount: 0,
  hasTranslatableContent: false,
  ...patch,
});

async function monter(props: Parameters<typeof StoryActionRail>[0]): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(<StoryActionRail {...props} />));
  return container;
}

const traceOf = (body: string): string | undefined => /d="([^"]+)"/.exec(body)?.[1];
const bouton = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[data-story-action="bookmark"]');
const actions = (host: HTMLElement): readonly string[] =>
  [...host.querySelectorAll('[data-story-action]')].map((el) => el.getAttribute('data-story-action') ?? '');

describe('le marque-page du lecteur de stories', () => {
  test('un gestionnaire remis ⇒ le marque-page se pose entre Réagir et Envoyer, avec le tracé du fil', async () => {
    const host = await monter({
      plan: resolveStoryActionRailPlan(inputs()),
      language: 'fr',
      handlers: { react: () => {}, bookmark: () => {}, forward: () => {} },
    });
    expect(actions(host)).toEqual(['react', 'bookmark', 'forward']);
    expect(bouton(host)?.querySelector('svg path')?.getAttribute('d')).toBe(traceOf(FEED_GLYPHS.bookmark.body));
  });

  test('sans gestionnaire, aucun marque-page (loi 4)', async () => {
    const host = await monter({ plan: resolveStoryActionRailPlan(inputs()), language: 'fr', handlers: { forward: () => {} } });
    expect(bouton(host)).toBeNull();
  });

  test('posé ⇒ `aria-pressed`, tracé PLEIN et anneau de l’auteur ; le libellé ne change pas', async () => {
    const handlers: StoryActionRailHandlers = { bookmark: () => {} };
    const host = await monter({ plan: resolveStoryActionRailPlan(inputs()), language: 'fr', handlers, pressed: { bookmark: false } });
    const libelle = bouton(host)?.getAttribute('aria-label');
    expect(libelle).toBe('Favori');
    expect(bouton(host)?.getAttribute('aria-pressed')).toBe('false');

    await act(async () =>
      root?.render(
        <StoryActionRail plan={resolveStoryActionRailPlan(inputs())} language="fr" handlers={handlers} pressed={{ bookmark: true }} accent="rgb(1, 2, 3)" />,
      ),
    );
    expect(bouton(host)?.getAttribute('aria-pressed')).toBe('true');
    expect(bouton(host)?.getAttribute('aria-label')).toBe(libelle ?? '');
    expect(bouton(host)?.querySelector('svg path')?.getAttribute('d')).toBe(traceOf(FEED_GLYPHS.bookmarkFill.body));
    expect(bouton(host)?.querySelector<HTMLElement>('[data-viewer-contour]')?.style.boxShadow).toContain('rgb(1, 2, 3)');
  });

  test('sur MA story, « Favori » et l’anneau « Enregistrer » d’un export en cours coexistent sous deux noms distincts', async () => {
    const host = await monter({
      plan: resolveStoryActionRailPlan(inputs({ isOwnStory: true })),
      language: 'fr',
      handlers: { bookmark: () => {} },
      saving: { progress: 0.4, cancellable: true },
      onCancelSave: () => undefined,
    });
    expect(host.querySelector('[data-story-action="bookmark"]')?.getAttribute('aria-label')).toBe('Favori');
    expect(host.querySelector('[data-story-save-ring]')?.getAttribute('aria-label')).toBe('Enregistrer');
  });

  test('le compte de favoris s’affiche au-dessus de zéro, et le toucher appelle le gestionnaire une fois', async () => {
    const appels: string[] = [];
    const host = await monter({
      plan: resolveStoryActionRailPlan(inputs()),
      language: 'fr',
      handlers: { bookmark: () => appels.push('bookmark') },
      counts: { bookmark: 5 },
    });
    expect(bouton(host)?.textContent).toContain('5');
    await act(async () => bouton(host)?.click());
    expect(appels).toEqual(['bookmark']);
  });
});
