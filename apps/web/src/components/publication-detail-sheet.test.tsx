import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import type { SocialEvent } from '@/lib/api/social-events';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { detailSheetSearchOf } from '@/lib/view/content-open';
import { readingTelemetry } from '@/lib/view/reading-telemetry';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PublicationDetailSheet } from './publication-detail-sheet';

/**
 * **LA FEUILLE DE DÉTAIL D'UNE PUBLICATION** (#21167) — toucher la carte d'un
 * contenu dans une conversation ouvre, AU-DESSUS d'elle, la publication en
 * entier et son fil de commentaires, comme iOS et Android. Elle se ferme par
 * son ✕, par Échap ou par le retour, rend le focus à la carte, et compte UNE
 * vue avec la provenance de la carte.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const POST = 'post-text-rank2';
const original = readingTelemetry.record;
let events: SocialEvent[] = [];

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
beforeEach(() => {
  events = [];
  readingTelemetry.record = (event) => void events.push(event);
});

type Mounted = { readonly root: Root; readonly host: HTMLElement };
const mounted: Mounted[] = [];
afterEach(() => {
  readingTelemetry.record = original;
  mounted.splice(0).forEach(({ root, host }) => {
    act(() => root.unmount());
    host.remove();
  });
  appQueryClient.clear();
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
async function until(predicate: () => boolean): Promise<void> {
  for (let tour = 0; tour < 100 && !predicate(); tour += 1) await settle();
}

const dialog = () => document.querySelector<HTMLDialogElement>('dialog[data-publication-detail]');

async function mount(params: { readonly postId?: string; readonly trackingToken?: string | null } = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const card = document.createElement('a');
  card.href = '#carte';
  host.append(card);
  const root = createRoot(host.appendChild(document.createElement('div')));
  mounted.push({ root, host });
  let closed = 0;
  const render = (open: boolean) =>
    root.render(
      <QueryClientProvider client={appQueryClient}>
        {open ? (
          <PublicationDetailSheet
            postId={params.postId ?? POST}
            search={detailSheetSearchOf({ origin: 'link_preview', trackingToken: params.trackingToken ?? null })}
            returnFocus={card}
            onClose={() => {
              closed += 1;
              act(() => render(false));
            }}
          />
        ) : null}
      </QueryClientProvider>,
    );
  await act(async () => render(true));
  await settle();
  return { host, card, closed: () => closed };
}

describe('la feuille de détail d’une publication', () => {
  test('elle s’ouvre en modale nommée « Publication », hors de la bulle, avec la carte entière et ses commentaires', async () => {
    const { host } = await mount();
    await until(() => dialog()?.querySelector('[data-feed-card-id]') !== null);
    const sheet = dialog();
    expect(sheet?.open).toBe(true);
    expect(sheet?.getAttribute('data-sheet-presentation')).toBe('fullscreen');
    expect(sheet?.querySelector('[data-sheet-title]')?.textContent).toBe('Publication');
    expect(sheet?.querySelector(`[data-feed-card-id="${POST}"]`)).not.toBeNull();
    expect(sheet?.textContent).toContain('Commentaires');
    expect(host.contains(sheet ?? null)).toBe(false);
  });

  test('une vue, comptée tout de suite, avec la provenance de la carte ; jamais deux', async () => {
    await mount();
    await until(() => events.some((event) => event.type === 'view'));
    const views = events.filter((event) => event.type === 'view');
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ postId: POST, surface: 'detail', provenance: 'listing', origin: 'link_preview' });
  });

  test('venue d’un lien suivi : la vue dit tracking_link, l’impression shared_link', async () => {
    await mount({ trackingToken: 'Ab3xYz' });
    await until(() => events.some((event) => event.type === 'view'));
    expect(events.find((event) => event.type === 'view')).toMatchObject({ provenance: 'tracking_link' });
    expect(events.find((event) => event.type === 'impression')).toMatchObject({ source: 'shared_link' });
  });

  test('Échap la ferme, et le focus revient à la carte', async () => {
    const { card, closed } = await mount();
    await until(() => dialog() !== null);
    await act(async () => {
      dialog()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      dialog()?.close();
    });
    await settle();
    expect(closed()).toBe(1);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(card);
  });

  test('refusée (supprimée, hors audience) : la ligne « plus disponible », sans carte ni fil', async () => {
    const refused = '66f0c0ffee0000000000dead';
    await mount({ postId: refused });
    await until(() => dialog()?.querySelector('[data-publication-detail-unavailable]') !== null);
    expect(dialog()?.querySelector('[data-publication-detail-unavailable]')?.textContent).toContain('plus disponible');
    expect(dialog()?.querySelector('[data-feed-card-id]')).toBeNull();
    expect(dialog()?.textContent).not.toContain('Commentaires');
  });
});
