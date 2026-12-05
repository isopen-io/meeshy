import { QueryClientProvider } from '@tanstack/react-query';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { SHEET_MOTION_MS } from '@/lib/view/dialog-exit';
import { READING_COLUMN_MAX } from '@/lib/view/reading-column';
import type { CommentsSheetHost } from '@/lib/view/use-comments-sheet-host';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentsSheetPortal } from './publication-comments-sheet-lazy';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await import('@/components/publication-comments-sheet');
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
});

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

function Host({ presentation }: { readonly presentation: 'list' | 'stage' }) {
  const [postId, setPostId] = useState<string | null>(null);
  const host: CommentsSheetHost = {
    postId,
    open: setPostId,
    close: () => setPostId(null),
    writing: null,
    reportWriting: () => undefined,
  };
  return (
    <div className="relative">
      <button type="button" data-open onClick={() => host.open('reel-portrait')} />
      <CommentsSheetPortal host={host} presentation={presentation} />
    </div>
  );
}

async function openSheet(presentation: 'list' | 'stage'): Promise<HTMLDivElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => root.render(<QueryClientProvider client={appQueryClient}><Host presentation={presentation} /></QueryClientProvider>));
  await act(async () => container.querySelector<HTMLButtonElement>('[data-open]')?.click());
  await wait(30);
  return container;
}

const sheet = (el: ParentNode) => el.querySelector<HTMLElement>('[data-story-comments-sheet]');

describe('la feuille des commentaires d’une liste se détache de ce qu’elle couvre', () => {
  test('au-dessus du Fil : poignée, ombre portée, colonne bornée et voile', async () => {
    const el = await openSheet('list');
    expect(sheet(el)?.querySelector('[data-comments-sheet-handle]')?.getAttribute('aria-hidden')).toBe('true');
    expect(sheet(el)?.classList.contains('shadow-cast')).toBe(true);
    expect(sheet(el)?.style.maxWidth).toBe(`${READING_COLUMN_MAX}px`);
    expect(el.querySelector('[data-comments-sheet-scrim]')).not.toBeNull();
  });

  test('toucher le voile referme la feuille', async () => {
    const el = await openSheet('list');
    await act(async () => el.querySelector<HTMLElement>('[data-comments-sheet-scrim]')?.click());
    expect(el.querySelector('[data-comments-sheet-motion]')?.hasAttribute('data-leaving')).toBe(true);
  });

  test('dans un lecteur plein cadre, la feuille garde sa forme : ni poignée, ni voile, ni borne', async () => {
    const el = await openSheet('stage');
    expect(sheet(el)?.querySelector('[data-comments-sheet-handle]')).toBeNull();
    expect(el.querySelector('[data-comments-sheet-scrim]')).toBeNull();
    expect(sheet(el)?.style.maxWidth).toBe('');
  });
});

describe('la feuille monte du bas et y redescend', () => {
  test('elle entre dans une enveloppe de mouvement, distincte de la feuille', async () => {
    const el = await openSheet('stage');
    const motion = el.querySelector<HTMLElement>('[data-comments-sheet-motion]');
    expect(motion).not.toBeNull();
    expect(motion?.contains(sheet(el))).toBe(true);
    expect(motion?.hasAttribute('data-leaving')).toBe(false);
  });

  test('refermée, elle reste le temps de sa sortie, inerte, puis quitte le document', async () => {
    const el = await openSheet('stage');
    await act(async () => el.querySelector<HTMLButtonElement>('[data-story-comments-close]')?.click());
    const motion = el.querySelector<HTMLElement>('[data-comments-sheet-motion]');
    expect(motion?.hasAttribute('data-leaving')).toBe(true);
    expect(motion?.hasAttribute('inert')).toBe(true);
    expect(sheet(el)).not.toBeNull();
    await wait(SHEET_MOTION_MS + 60);
    expect(sheet(el)).toBeNull();
  });
});

describe('ouvrir la feuille ne fait pas défiler l’écran qui la porte', () => {
  test('le focus entre dans la feuille sans demander de défilement, pendant que la feuille monte encore', async () => {
    const calls: { readonly target: EventTarget; readonly options: FocusOptions | undefined }[] = [];
    const original = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function focus(this: HTMLElement, options?: FocusOptions) {
      calls.push({ target: this, options });
      original.call(this, options);
    };
    try {
      const el = await openSheet('list');
      const intoSheet = calls.filter((call) => call.target === sheet(el));
      expect(intoSheet.length).toBeGreaterThan(0);
      expect(intoSheet.every((call) => call.options?.preventScroll === true)).toBe(true);
    } finally {
      HTMLElement.prototype.focus = original;
    }
  });
});
