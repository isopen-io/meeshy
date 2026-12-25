import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { mediaLibraryAvailability } from '@/lib/api/media-library-availability';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import type { KernelKeepLot } from '@/lib/kernel/kernel-offer';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubGlobal } from '@/test-support/global-patch';
import { settle } from '@/test-support/kernel-bench';

import OwnMediaPanel, { type OwnMediaDeps } from './composer-own-media-panel';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
const mounted: QueryClient[] = [];
afterEach(async () => {
  await mounter.unmountAll();
  mediaLibraryAvailability.learnServed();
  mounted.splice(0).forEach((client) => client.unmount());
});
afterAll(() => releaseHappyDomIfRegistered());

const row = (id: string, over: Record<string, unknown> = {}) => ({ id, mimeType: 'image/jpeg', fileUrl: `/uploads/${id}.jpg`, thumbnailUrl: null, originalName: `${id}.jpg`, origin: { createdAt: '2026-12-02T10:00:00.000Z' }, ...over });

async function panel(options: { readonly hasKernel?: boolean; readonly attached?: readonly string[]; readonly fetchPiece?: OwnMediaDeps['fetchPiece']; readonly answer?: (path: string) => ApiResult<unknown> } = {}) {
  const asked: string[] = [];
  const joined: { readonly files: readonly File[]; readonly key: string | undefined }[] = [];
  const left: string[] = [];
  const seen = { backs: 0 };
  const kept: KernelKeepLot[] = [];
  const deps: OwnMediaDeps = {
    client: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    transport: {
      request: async <T,>(request: HttpRequest) => {
        asked.push(request.path);
        const page = request.path.includes('cursor=') ? { data: [row('m3')] } : { data: [row('m1'), row('m2')], pagination: { nextCursor: 'c2' } };
        return (options.answer?.(request.path) ?? { ok: true, ...page }) as ApiResult<T>;
      },
    },
    fetchPiece: options.fetchPiece ?? (async (media) => ({ status: 'ready', blob: new Blob(['octets'], { type: 'image/jpeg' }), fileName: media.originalName })),
    kernel: { isOffered: () => options.hasKernel === true, prepare: async () => undefined, keep: async (lot) => void kept.push(lot), Page: ({ onExit }) => <button type="button" data-page onClick={onExit} /> },
  };
  deps.client.mount();
  mounted.push(deps.client);
  const host = await mounter.mount(
    <OwnMediaPanel deps={deps} text={kernelTextOf('fr')} attached={options.attached ?? []} onJoin={(files, markOf) => void joined.push({ files, key: files[0] === undefined ? undefined : markOf(files[0]).sourceKey })} onLeave={(key) => void left.push(key)} onBack={() => void (seen.backs += 1)} />,
  );
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 200 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.innerHTML}`);
  };
  const press = async (selector: string): Promise<void> => {
    await until(selector, () => host.querySelector(selector) !== null);
    await act(async () => host.querySelector<HTMLElement>(selector)?.click());
  };
  return { host, asked, joined, left, kept, seen, until, press };
}

describe('mes Scènes dans le panneau d’ajout (#21489)', () => {
  test('toucher un média le joint sous sa source, à la date de sa publication', async () => {
    const s = await panel();
    await s.press('[data-scene-media="m1"]');
    await s.until('le média joint', () => s.joined.length === 1);
    const [file] = s.joined[0]?.files ?? [];
    expect([file?.name, file?.type, file?.lastModified, s.joined[0]?.key]).toEqual(['m1.jpg', 'image/jpeg', Date.parse('2026-12-02T10:00:00.000Z'), 'scene:m1']);
  });

  test('un média déjà joint porte son numéro, et le toucher le retire', async () => {
    const s = await panel({ attached: ['autre', 'scene:m2'] });
    await s.until('la tuile', () => s.host.querySelector('[data-scene-media="m2"]') !== null);
    const tile = s.host.querySelector('[data-scene-media="m2"]');
    expect(tile?.getAttribute('aria-label')).toContain('Joint, numéro 2');
    expect(tile?.getAttribute('aria-pressed')).toBe('true');
    await s.press('[data-scene-media="m2"]');
    expect([s.left, s.joined]).toEqual([['scene:m2'], []]);
  });

  test('la puce change de genre, « Plus » demande la page suivante', async () => {
    const s = await panel();
    await s.press('[data-kernel-action="scene-more"]');
    await s.until('la page suivante', () => s.host.querySelector('[data-scene-media="m3"]') !== null);
    await s.press('[data-scene-kind="reel"]');
    await s.until('les réels', () => s.asked.some((path) => path.includes('kind=reel')));
    expect(s.asked[1]).toContain('cursor=c2');
  });

  test('sans Kernel servi, pas d’onglet ; servi, il s’ouvre et en sortir rend Meeshy', async () => {
    expect((await panel()).host.querySelector('[data-own-tab]')).toBeNull();
    const s = await panel({ hasKernel: true });
    expect([...s.host.querySelectorAll('[data-own-tab]')].map((tab) => tab.textContent?.trim())).toEqual(['Meeshy', 'Kernel']);
    await s.press('[data-own-tab="kernel"]');
    expect(s.host.querySelector('[data-scene-kind]')).toBeNull();
    await s.press('[data-page]');
    expect([s.host.querySelector('[data-page]'), s.host.querySelector('[data-scene-kind]') === null]).toEqual([null, false]);
  });

  test('l’appui long garde la publication dans le Kernel ; jamais la story d’un autre, ni sans Kernel (#24422)', async () => {
    const mine = { createdAt: '2026-12-02T10:00:00.000Z', postId: 'p1', mediaCount: 2, copiesEphemeralSource: false };
    const answer = () => ({ ok: true, data: [row('b', { origin: { ...mine, mediaIndex: 1 } }), row('a', { origin: { ...mine, mediaIndex: 0 } }), row('copie', { origin: { ...mine, postId: 'p2', mediaCount: 1, copiesEphemeralSource: true } })] }) as ApiResult<unknown>;
    const hold = async (s: Awaited<ReturnType<typeof panel>>, id: string): Promise<void> => {
      await s.until(id, () => s.host.querySelector(`[data-scene-media="${id}"]`) !== null);
      await act(async () => void s.host.querySelector(`[data-scene-media="${id}"]`)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    };
    const s = await panel({ hasKernel: true, answer });
    await hold(s, 'b');
    await hold(s, 'copie');
    expect(s.kept.map(({ medias, shown }) => [medias.map(({ id }) => id), shown])).toEqual([[['a', 'b'], 1]]);
    expect(s.joined).toEqual([]);
    const without = await panel({ answer });
    await hold(without, 'b');
    expect(without.kept).toEqual([]);
  });

  test('un média qui ne descend pas le dit, une liste en panne se redemande', async () => {
    const s = await panel({ fetchPiece: async () => ({ status: 'failed', notice: 'media.viewer.offline' }) });
    await s.press('[data-scene-media="m1"]');
    await s.until('l’échec', () => s.host.querySelector('[role="alert"]')?.textContent === 'Impossible de joindre ce fichier');
    expect(s.joined).toEqual([]);
    const broken = await panel({ answer: () => ({ ok: false, status: 500, error: 'x' }) as never });
    await broken.until('la panne', () => broken.host.textContent?.includes('Impossible de charger tes médias') === true);
    await broken.press('[data-kernel-action="scene-retry"]');
    await broken.until('une seconde demande', () => broken.asked.length === 2);
  });

  test('une suite en échec se dit et ne se redemande qu’au geste, même quand sa fin reste à l’écran', async () => {
    const reached = new Set<() => void>();
    const rendre = stubGlobal(globalThis, 'IntersectionObserver', class {
      constructor(private readonly seen: (entries: readonly { readonly isIntersecting: boolean }[]) => void) {}
      private readonly reach = (): void => this.seen([{ isIntersecting: true }]);
      observe(): void { reached.add(this.reach); queueMicrotask(() => reached.has(this.reach) && this.reach()); }
      disconnect(): void { reached.delete(this.reach); }
    });
    try {
      const s = await panel({ answer: (path) => (path.includes('cursor=') ? { ok: false, status: 502, error: 'x' } : { ok: true, data: [row('m1')], pagination: { nextCursor: 'c2' } }) as ApiResult<unknown> });
      await s.until('l’échec', () => s.host.querySelector('[role="alert"]') !== null);
      await act(() => settle(60));
      expect([s.asked.length, reached.size, s.host.querySelector('[role="alert"]')?.textContent]).toEqual([2, 0, 'Impossible de charger tes médias']);
      await s.press('[data-kernel-action="scene-more"]');
      await s.until('une nouvelle demande', () => s.asked.length === 3);
    } finally {
      rendre();
    }
  });

  test('hors ligne sans rien en mémoire, la phrase le dit : aucun anneau ne tourne', async () => {
    onlineManager.setOnline(false);
    try {
      const s = await panel();
      expect(s.host.querySelector('[role="alert"]')?.textContent).toBe('Pas de connexion. Réessaie une fois en ligne.');
      expect(s.host.querySelector('[role="progressbar"], [role="status"]')).toBeNull();
      await act(async () => onlineManager.setOnline(true));
      await s.until('les médias', () => s.host.querySelector('[data-scene-media="m1"]') !== null);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  test('la coupure pendant la suite se dit sous les tuiles déjà là, sans anneau', async () => {
    const s = await panel();
    await s.until('la première page', () => s.host.querySelector('[data-scene-media="m1"]') !== null);
    try {
      await act(async () => onlineManager.setOnline(false));
      await s.press('[data-kernel-action="scene-more"]');
      await s.until('la phrase', () => s.host.querySelector('[role="alert"]')?.textContent === 'Pas de connexion. Réessaie une fois en ligne.');
      expect(['[data-scene-media="m1"]', '[role="progressbar"]', '[data-kernel-action="scene-more"]'].map((selector) => s.host.querySelector(selector) !== null)).toEqual([true, false, false]);
      await act(async () => onlineManager.setOnline(true));
      await s.until('la suite', () => s.host.querySelector('[data-scene-media="m3"]') !== null);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  test('une passerelle sans Scènes ouvre droit sur le Kernel ; sans l’un ni l’autre, le panneau se replie', async () => {
    const answer = (): ApiResult<unknown> => ({ ok: false, status: 404, error: 'x' }) as ApiResult<unknown>;
    const s = await panel({ hasKernel: true, answer });
    await s.until('le Kernel', () => s.host.querySelector('[data-page]') !== null);
    expect([s.host.querySelector('[data-own-tab]'), s.seen.backs]).toEqual([null, 0]);
    await s.press('[data-page]');
    expect(s.seen.backs).toBe(1);
    mediaLibraryAvailability.learnServed();
    const none = await panel({ answer });
    await none.until('le repli', () => none.seen.backs === 1);
    expect(none.host.textContent).not.toContain('Aucun média');
  });

  test('le panneau est l’écran de son onglet, et reprend le focus que la tuile a emporté', async () => {
    const s = await panel({ hasKernel: true });
    const body = s.host.querySelector('[data-own-body]');
    expect(document.activeElement).toBe(body);
    expect([body?.getAttribute('role'), body?.getAttribute('aria-label')]).toEqual(['tabpanel', 'Meeshy']);
    expect([...s.host.querySelectorAll('[data-own-tab]')].map((tab) => tab.getAttribute('aria-controls'))).toEqual([body?.id ?? '', body?.id ?? '']);
  });

  test('une page sans tuile qui a une suite charge encore : « Aucun média » ne se dit qu’au bout', async () => {
    const s = await panel({ answer: (path) => (path.includes('cursor=') ? { ok: true, data: [] } : { ok: true, data: [], pagination: { nextCursor: 'c2' } }) as ApiResult<unknown> });
    await s.until('la suite', () => s.host.querySelector('[data-kernel-action="scene-more"]') !== null);
    expect(s.host.textContent).not.toContain('Aucun média');
    await s.press('[data-kernel-action="scene-more"]');
    await s.until('le vide', () => s.host.textContent?.includes('Aucun média dans tes Scènes') === true);
  });
});
