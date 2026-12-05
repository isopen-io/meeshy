import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { callStore } from '@/lib/calls/call-store';
import { navigate } from '@/lib/router';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Router } from './route-table';

/**
 * La route ENTIÈRE montée sur fixtures (patron `story-languages.test.tsx`) :
 * Republier au rail de la story d'autrui, Signaler et Supprimer au menu « … »
 * — les gestes de la section « acte » du menu d'iOS (`StoryViewerView+Header.swift`).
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

describe('/story/st-amie-1 — réagir ouvre la barre de réactions, comme iOS', () => {
  test('le cœur ouvre la barre sans rien envoyer ; un retap la referme', async () => {
    const host = await mountAt('/story/st-amie-1');
    const heart = host.querySelector<HTMLButtonElement>('[data-story-action="react"]');
    await act(async () => heart?.click());
    const tray = await waitFor(host, '[data-viewer-reactions]');
    expect(tray.querySelectorAll('[data-viewer-reaction]').length).toBeGreaterThan(1);
    expect(heart?.getAttribute('aria-pressed')).toBe('true');
    await act(async () => heart?.click());
    expect(host.querySelector('[data-viewer-reactions]:not([data-leaving])')).toBeNull();
  });

  test('choisir un émoji le pose sur la story et referme la barre', async () => {
    const host = await mountAt('/story/st-amie-1');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-story-action="react"]')?.click());
    const tray = await waitFor(host, '[data-viewer-reactions]');
    await act(async () => tray.querySelector<HTMLButtonElement>('[data-viewer-reaction="🔥"]')?.click());
    expect(host.querySelector('[data-viewer-reactions]:not([data-leaving])')).toBeNull();
    for (let attempt = 0; attempt < 40 && host.querySelector('[data-story-action="react"]')?.getAttribute('aria-pressed') !== 'true'; attempt += 1) await tick();
    expect(host.querySelector('[data-story-action="react"]')?.getAttribute('aria-pressed')).toBe('true');
  });
});
