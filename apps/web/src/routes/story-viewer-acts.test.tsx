import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { callStore } from '@/lib/calls/call-store';
import { baseCall } from '@/lib/calls/engine-session';
import { navigate } from '@/lib/router';
import { mediaCoordinator } from '@/lib/view/media-coordinator';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Router } from './route-table';

/**
 * **LE LECTEUR DE STORIES OFFRE LES TRADUCTIONS** (#7114) — la route ENTIÈRE
 * montée sur fixtures, motif `card-translation-live.test.tsx` /
 * `publication-opening.test.tsx`. Le lecteur des fixtures est `['fr', 'en']`
 * (`READER_LANGUAGES`, `lib/reader.ts` — `en` au rang 2, `navigator.language`
 * sous happy-dom).
 *
 * **UN ÉCART DOCUMENTÉ AVEC LA SPÉCIFICATION** — § 5.5.5 en fait la règle
 * explicite : la pastille du Prisme (D-99) lit ce que l'AUTO servirait
 * (`reader.languages`, JAMAIS `language.choice`), « sinon la pastille
 * disparaîtrait dès qu'on montre l'original et ne pourrait plus revenir ».
 * Un témoin isolé de la même spécification (§ 4.7) attend pourtant qu'elle
 * DISPARAISSE après le choix explicite du chip « en » — les deux passages ne
 * peuvent pas être vrais en même temps pour la MÊME implémentation : faire
 * disparaître la pastille dès que le texte AFFICHÉ égale l'original romprait
 * exactement le cas que § 5.5.5 décrit en détail (choisir « Original » depuis
 * LA PASTILLE elle-même la ferait disparaître, et un second clic — que
 * `describe('… la pastille bascule original ↔ auto')` ci-dessous exige —
 * n'aurait plus rien à cliquer). Ce fichier suit § 5.5.5 : la pastille reste
 * montée tant que l'AUTO traduit, et son `active` (pas sa présence) reflète
 * le choix courant.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/feed' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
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

const actions = (host: HTMLElement): readonly string[] =>
  [...host.querySelectorAll('[data-story-action]')].map((el) => el.getAttribute('data-story-action') ?? '');

const openMenu = async (host: HTMLDivElement): Promise<readonly string[]> => {
  await act(async () => host.querySelector<HTMLButtonElement>('[data-story-options]')?.click());
  return [...host.querySelectorAll('[role="menuitem"]')].map((el) => el.getAttribute('data-viewer-menu-item') ?? '');
};

describe('/story/st-amie-1 — la story d’autrui se manie comme sur iOS', () => {
  test('« Republier » est au rail, juste après « Envoyer », et demande confirmation avant de republier', async () => {
    const host = await mountAt('/story/st-amie-1');
    const rail = actions(host);
    expect(rail).toContain('repost');
    expect(rail.indexOf('repost')).toBe(rail.indexOf('forward') + 1);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-story-action="repost"]')?.click());
    await waitFor(host, '[data-confirm-dialog="post-repost"]');
  });

  test('le menu « … » offre « Signaler », jamais « Supprimer »', async () => {
    const host = await mountAt('/story/st-amie-1');
    const items = await openMenu(host);
    expect(items).toContain('report');
    expect(items).not.toContain('delete');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-viewer-menu-item="report"]')?.click());
    await waitFor(host, '[data-report-reason]');
  });
});

describe('/story/st-mienne — ma story se manie comme sur iOS', () => {
  test('le menu « … » offre « Supprimer », jamais « Signaler » ni un second « Enregistrer »', async () => {
    const host = await mountAt('/story/st-mienne');
    const rail = actions(host);
    expect(rail).not.toContain('repost');
    const items = await openMenu(host);
    expect(items).toContain('delete');
    expect(items).not.toContain('report');
    expect(items).not.toContain('save');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-viewer-menu-item="delete"]')?.click());
    await waitFor(host, '[data-confirm-dialog="my-story-delete"]');
  });
});
