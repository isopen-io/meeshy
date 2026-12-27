import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { callStore } from '@/lib/calls/call-store';
import { baseCall } from '@/lib/calls/engine-session';
import { navigate } from '@/lib/router';
import { loadTranslationSheetCatalog } from '@/lib/i18n-translation-sheet-catalog';
import { clearTranslationChoices } from '@/lib/translation/choices';
import { mediaCoordinator } from '@/lib/view/media-coordinator';
import { withAutomaticTranslation } from '@/test-support/automatic-translation';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Router } from './route-table';

/**
 * LA TRADUCTION D'UNE STORY (#26316) — la route ENTIÈRE montée sur fixtures : l'original se lit d'abord, la marque
 * sous la légende mène au français et en ramène, « Traduire » du menu ouvre la feuille commune.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/feed' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadTranslationSheetCatalog('fr');
  await import('@/components/content-translation-sheet');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  appQueryClient.clear();
  clearTranslationChoices();
  callStore.setState({ call: null });
  navigate('/feed', true);
});

const tick = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

async function waitFor(container: HTMLDivElement, selector: string): Promise<Element> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = container.querySelector(selector);
    if (found !== null) return found;
    await tick();
  }
  throw new Error(`élément jamais monté : ${selector}`);
}

async function waitUntil(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (condition()) return;
    await tick();
  }
  throw new Error('condition jamais atteinte');
}

async function mountAt(url: string): Promise<HTMLDivElement> {
  navigate(url, true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <Router wrap={(children) => children} skeleton={null} />
      </QueryClientProvider>,
    );
  });
  await waitFor(container, '[data-story-scene]');
  return container;
}

const legendText = (host: HTMLDivElement): { readonly text: string; readonly lang: string | null } | null => {
  const p = host.querySelector('[data-story-scene] p:not([role="status"]):not([data-story-media-caption])');
  return p === null ? null : { text: p.textContent ?? '', lang: p.getAttribute('lang') };
};

const mark = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[data-content-translation] button');
const press = (button: HTMLButtonElement | null | undefined) => act(async () => button?.click());
const sceneOf = (host: HTMLElement) => host.querySelector('[data-story-scene]');
const sheet = () => document.querySelector('dialog[open]');

async function openSheetFromMenu(host: HTMLDivElement): Promise<void> {
  await press(host.querySelector<HTMLButtonElement>('[data-story-options]'));
  await waitUntil(() => translateItem() !== undefined);
  await press(translateItem());
  await waitUntil(() => sheet() !== null);
}
const translateItem = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent?.trim() === 'Traduire');

describe('/story/st-amie-1 — une story anglaise, sans traduction automatique', () => {
  test('l’original se lit ; la marque mène au français, puis ramène à l’original', async () => {
    const host = await mountAt('/story/st-amie-1');
    expect(legendText(host)).toEqual({ text: 'Hello from the park!', lang: 'en' });
    /* La marque est un chunk à part (`lazy`) : elle peut arriver après la scène. */
    await waitFor(host, '[data-content-translation] button');
    expect(mark(host)?.textContent).toBe('Voir en français');
    await press(mark(host));
    expect(legendText(host)).toEqual({ text: 'Bonjour depuis le parc !', lang: 'fr' });
    expect(mark(host)?.textContent).toBe('Voir l’original');
    await press(mark(host));
    expect(legendText(host)).toEqual({ text: 'Hello from the park!', lang: 'en' });
  });

  test('plus de bouton « Traductions » au rail ni de pastille dans l’en-tête : une seule action', async () => {
    const host = await mountAt('/story/st-amie-1');
    await waitFor(host, '[data-content-translation] button');
    expect(host.querySelector('[data-story-action="translations"]')).toBeNull();
    expect(host.querySelectorAll('[data-content-translation]')).toHaveLength(1);
  });

  test('toucher la marque ne fait ni avancer ni figer la story', async () => {
    const host = await mountAt('/story/st-amie-1');
    await act(async () => {
      mark(host)?.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
      mark(host)?.dispatchEvent(new window.PointerEvent('pointerup', { bubbles: true, clientX: 10, clientY: 10 }));
    });
    expect(sceneOf(host)?.getAttribute('data-story-scene')).toBe('st-amie-1');
    expect(sceneOf(host)?.hasAttribute('data-story-paused')).toBe(false);
  });

  test('« Traduire » du menu ouvre la feuille commune, la story BOUCLE dessous (#9821), un appel la fige', async () => {
    const host = await mountAt('/story/st-amie-1');
    await openSheetFromMenu(host);
    expect(sceneOf(host)?.getAttribute('data-story-hold')).toBe('loop');
    const ringing = baseCall({ conversationId: 'c1', media: 'audio', title: 'Grace', avatar: null, isGroup: false }, 'incoming', { kind: 'incoming' });
    await act(async () => callStore.setState({ call: ringing }));
    expect(sceneOf(host)?.getAttribute('data-story-hold')).toBe('pause');
  });

  test('la version choisie est celle de CETTE story : la suivante se lit en original', async () => {
    const host = await mountAt('/story/st-amie-1');
    await press(mark(host));
    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    await waitUntil(() => sceneOf(host)?.getAttribute('data-story-scene') === 'st-amie-2');
    expect(mark(host)?.textContent ?? null).not.toBe('Voir l’original');
  });
});

describe('/story/st-amie-1 — la traduction automatique est activée', () => {
  withAutomaticTranslation();

  test('le français se lit d’emblée, l’original reste à un geste', async () => {
    const host = await mountAt('/story/st-amie-1');
    expect(legendText(host)).toEqual({ text: 'Bonjour depuis le parc !', lang: 'fr' });
    await press(mark(host));
    expect(legendText(host)).toEqual({ text: 'Hello from the park!', lang: 'en' });
  });
});

describe('/story/st-mienne?scope=mine — l’auteur et sa propre story, écrite dans sa langue', () => {
  test('aucune marque sous un texte qu’il sait lire, mais « Traduire » reste au menu', async () => {
    const host = await mountAt('/story/st-mienne?scope=mine');
    expect(mark(host)).toBeNull();
    await openSheetFromMenu(host);
    expect(sheet()?.textContent).toContain('Original');
  });
});

describe('/story/st-mienne — la feuille « Vues » sur une story FIGÉE', () => {
  /* La pause voulue (Espace) tient sous la feuille (#9821) : un toucher sur une
     ligne de « Vues » ouvre le détail de la personne (#9727), il ne relance
     jamais la story qu'on a figée en dessous — la feuille est une couche,
     comme celle des commentaires. */
  test('toucher une ligne de « Vues » laisse la story figée', async () => {
    const host = await mountAt('/story/st-mienne?scope=mine');
    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(host.querySelector('[data-story-scene]')?.getAttribute('data-story-paused')).toBe('true');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-story-action="views"]')!.click());
    const row = await waitFor(host, '[data-story-viewer-open]');
    await act(async () => {
      row.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 400 }));
      row.dispatchEvent(new window.PointerEvent('pointerup', { bubbles: true, clientX: 200, clientY: 400 }));
    });
    expect(host.querySelector('[data-story-scene]')?.getAttribute('data-story-paused')).toBe('true');
  });
});

/* La voix d'un talkie reçu (#18822) interrompt le coordinateur de média : la story s'y FIGE au lieu de perdre sa
   diapo sous la voix, puis repart à sa place (#21129, jumelle de `PlaybackInterruption` iOS). */
describe('/story/st-amie-1 — la voix d’un talkie reçu', () => {
  test('fige la story pendant la voix, puis la fait repartir', async () => {
    const host = await mountAt('/story/st-amie-1');
    const scene = () => host.querySelector('[data-story-scene]');
    expect(scene()?.hasAttribute('data-story-paused')).toBe(false);

    let end = (): void => undefined;
    await act(async () => {
      end = mediaCoordinator.interrupt();
    });
    expect(scene()?.getAttribute('data-story-paused')).toBe('true');

    await act(async () => end());
    expect(scene()?.hasAttribute('data-story-paused')).toBe(false);
  });
});
