import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { viewProvenanceOf } from './content-open';
import { usePublicationDetailSheet, type PublicationDetailSheetHost } from './use-publication-detail-sheet';

/**
 * L'HÔTE DE LA FEUILLE DE DÉTAIL (#21167) — ce que la carte d'un contenu tient
 * pour ouvrir son détail au-dessus de la conversation : la publication
 * ouverte, la provenance que sa vue portera, l'élément qui reçoit le focus au
 * retour, et le clic d'un lien suivi, compté comme `/l/<jeton>` le comptait.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

type Mounted = { readonly root: Root; readonly host: HTMLElement };
const mounted: Mounted[] = [];

afterEach(() => {
  mounted.splice(0).forEach(({ root, host }) => {
    act(() => root.unmount());
    host.remove();
  });
});

const mount = () => {
  const counted: string[] = [];
  const seen: PublicationDetailSheetHost[] = [];
  function Harness() {
    const sheet = usePublicationDetailSheet({ origin: 'link_preview', countTrackedClick: (token) => counted.push(token) });
    seen.push(sheet);
    return <span data-state>{sheet.opened?.postId ?? 'fermée'}</span>;
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  act(() => root.render(<Harness />));
  const latest = () => seen[seen.length - 1] as PublicationDetailSheetHost;
  return { host, counted, seen, latest };
};

describe('usePublicationDetailSheet — ouvrir le détail sans quitter la conversation', () => {
  test('fermée au départ ; ouvrir pose la publication, sa provenance de carte et l’élément à qui rendre le focus', () => {
    const { host, latest, counted } = mount();
    expect(latest().opened).toBeNull();
    const card = document.createElement('a');
    act(() => latest().open({ postId: 'p1', trackingToken: null, invoker: card }));
    expect(host.querySelector('[data-state]')?.textContent).toBe('p1');
    const opened = latest().opened;
    expect(opened?.returnFocus).toBe(card);
    expect(viewProvenanceOf(opened?.search ?? new URLSearchParams(), '', [])).toEqual({ provenance: 'listing', origin: 'link_preview' });
    expect(counted).toEqual([]);
  });

  test('un lien suivi : le clic se compte une fois, et la vue dit tracking_link', () => {
    const { latest, counted } = mount();
    act(() => latest().open({ postId: 'p1', trackingToken: 'Ab3xYz', invoker: null }));
    expect(counted).toEqual(['Ab3xYz']);
    expect(viewProvenanceOf(latest().opened?.search ?? new URLSearchParams(), '', [])).toEqual({ provenance: 'tracking_link' });
  });

  test('fermer referme ; open et close gardent leur identité d’un rendu à l’autre', () => {
    const { host, latest, seen } = mount();
    const first = latest();
    act(() => first.open({ postId: 'p1', trackingToken: null, invoker: null }));
    const opening = latest().opened;
    if (opening === null) throw new Error('feuille fermée');
    act(() => latest().close(opening));
    expect(host.querySelector('[data-state]')?.textContent).toBe('fermée');
    expect(seen.every((sheet) => sheet.open === first.open && sheet.close === first.close)).toBe(true);
  });

  test('la fermeture tardive d’une feuille déjà remplacée ne referme pas la suivante', () => {
    const { host, latest } = mount();
    act(() => latest().open({ postId: 'p1', trackingToken: null, invoker: null }));
    const before = latest().opened;
    if (before === null) throw new Error('feuille fermée');
    act(() => latest().close(before));
    act(() => latest().open({ postId: 'p1', trackingToken: null, invoker: null }));
    act(() => latest().close(before));
    expect(host.querySelector('[data-state]')?.textContent).toBe('p1');
  });
});
