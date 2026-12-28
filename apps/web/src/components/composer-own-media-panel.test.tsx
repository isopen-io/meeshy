import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { mediaLibraryAvailability } from '@/lib/api/media-library-availability';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import type { KernelKeepRequest } from '@/lib/kernel/kernel-offer';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubGlobal } from '@/test-support/global-patch';
import { settle } from '@/test-support/kernel-bench';
import { openComposerPanel } from '@/lib/view/composer-panel-close';

import type { OwnLinks } from './composer-own-conversations';
import OwnMediaPanel, { type OwnMediaDeps, type OwnMediaPanelProps } from './composer-own-media-panel';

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

/** Les Scènes se demandent par genre : seules les stories en ont, ici. */
const stories = (answer: (path: string) => ApiResult<unknown>) => (path: string): ApiResult<unknown> => (/kind=(reel|post)/.test(path) ? ({ ok: true, data: [] } as ApiResult<unknown>) : answer(path));
const storyDemands = (asked: readonly string[]): number => asked.filter((path) => path.includes('kind=story')).length;

async function panel(options: { readonly hasKernel?: boolean; readonly keepsLinks?: boolean; readonly attached?: readonly string[]; readonly fetchPiece?: OwnMediaDeps['fetchPiece']; readonly answer?: (path: string) => ApiResult<unknown>; readonly links?: OwnLinks | null; readonly canBrowse?: boolean; readonly message?: OwnMediaPanelProps['message'] } = {}) {
  const asked: string[] = [];
  const joined: { readonly files: readonly File[]; readonly key: string | undefined }[] = [];
  const left: string[] = [];
  const seen = { backs: 0, went: [] as string[] };
  const kept: KernelKeepRequest[] = [];
  const deps: OwnMediaDeps = {
    client: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    transport: {
      request: async <T,>(request: HttpRequest) => {
        asked.push(request.path);
        const page = request.path.includes('cursor=') ? { data: [row('m3')] } : { data: [row('m1'), row('m2')], pagination: { nextCursor: 'c2' } };
        return (options.answer ?? stories(() => ({ ok: true, ...page }) as ApiResult<unknown>))(request.path) as ApiResult<T>;
      },
    },
    fetchPiece: options.fetchPiece ?? (async (media) => ({ status: 'ready', blob: new Blob(['octets'], { type: 'image/jpeg' }), fileName: media.originalName })),
    kernel: { isOffered: () => options.hasKernel === true, keepsLinks: () => options.keepsLinks !== false, prepare: async () => undefined, keep: async (request) => void kept.push(request), openConversation: ({ messageId }) => void seen.went.push(`ouvre ${messageId}`), Page: ({ onExit, onOpenConversation }) => <><button type="button" data-page onClick={onExit} /><button type="button" data-page-open onClick={() => onOpenConversation({ conversationId: 'c-1', messageId: 'm-1' })} /></> },
  };
  deps.client.mount();
  mounted.push(deps.client);
  const host = await mounter.mount(
    <OwnMediaPanel deps={deps} text={kernelTextOf('fr')} links={options.links ?? null} canBrowse={options.canBrowse ?? true} message={options.message ?? { text: '', onText: () => undefined }} attached={options.attached ?? []} onJoin={(files, markOf) => void joined.push({ files, key: files[0] === undefined ? undefined : markOf(files[0]).sourceKey })} onLeave={(key) => void left.push(key)} onBack={() => void (seen.backs += 1)} onClose={() => void seen.went.push('replié')} />,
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

const filtersOf = (host: ParentNode): readonly (string | null)[] => [...host.querySelectorAll('[data-space-filter]')].map((chip) => chip.getAttribute('data-space-filter'));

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
    await s.press('[data-space-filter="reel"]');
    await s.until('les réels', () => s.asked.some((path) => path.includes('kind=reel')));
    expect(s.asked.filter((path) => path.includes('cursor=')).map((path) => /kind=story.*cursor=c2/.test(path))).toEqual([true]);
  });

  test('tous genres mêlés, la grille reste rangée par date quand la suite arrive', async () => {
    const at = (type: string, day: string) => ({ origin: { type, createdAt: `2026-12-${day}T10:00:00.000Z` } });
    const s = await panel({
      answer: (path) => {
        if (path.includes('kind=reel')) return { ok: true, data: [] };
        if (path.includes('kind=post')) return { ok: true, data: [row('p10', at('POST', '10')), row('p02', at('POST', '02'))] };
        return (path.includes('cursor=') ? { ok: true, data: [row('s05', at('STORY', '05'))] } : { ok: true, data: [row('s12', at('STORY', '12')), row('s08', at('STORY', '08'))], pagination: { nextCursor: 'c2' } }) as ApiResult<unknown>;
      },
    });
    const tiles = (): readonly (string | null)[] => [...s.host.querySelectorAll('[data-scene-media]')].map((tile) => tile.getAttribute('data-scene-media'));
    await s.until('la première page', () => tiles().length > 0);
    expect(tiles()).toEqual(['s12', 'p10', 's08']);
    await s.press('[data-kernel-action="scene-more"]');
    await s.until('la suite', () => tiles().length > 3);
    expect(tiles()).toEqual(['s12', 'p10', 's08', 's05', 'p02']);
  });

  test('sans Kernel servi, pas d’onglet ; servi, il s’ouvre et en sortir rend Meeshy', async () => {
    expect((await panel()).host.querySelector('[data-own-tab]')).toBeNull();
    const s = await panel({ hasKernel: true });
    expect([...s.host.querySelectorAll('[data-own-tab]')].map((tab) => tab.textContent?.trim())).toEqual(['Meeshy', 'Kernel']);
    await s.press('[data-own-tab="kernel"]');
    expect(s.host.querySelector('[data-space-filter]')).toBeNull();
    await s.press('[data-page]');
    expect([s.host.querySelector('[data-page]'), s.host.querySelector('[data-space-filter]') === null]).toEqual([null, false]);
  });

  test('« Voir dans la conversation » replie le panneau, puis ouvre la conversation sur le message (#26055)', async () => {
    const s = await panel({ hasKernel: true });
    await s.press('[data-own-tab="kernel"]');
    await s.press('[data-page-open]');
    expect(s.seen.went).toEqual(['replié', 'ouvre m-1']);
  });

  test('l’appui long garde le lien de la publication ; jamais la story d’un autre, ni sans Kernel qui prend les liens (#26059)', async () => {
    const mine = { createdAt: '2026-12-02T10:00:00.000Z', postId: 'p1', type: 'STORY', excerpt: 'À la plage', copiesEphemeralSource: false };
    const answer = stories(() => ({ ok: true, data: [row('b', { origin: mine }), row('muette', { origin: { ...mine, postId: 'p3', excerpt: null } }), row('copie', { origin: { ...mine, postId: 'p2', copiesEphemeralSource: true } })] }) as ApiResult<unknown>);
    const hold = async (s: Awaited<ReturnType<typeof panel>>, id: string): Promise<void> => {
      await s.until(id, () => s.host.querySelector(`[data-scene-media="${id}"]`) !== null);
      await act(async () => void s.host.querySelector(`[data-scene-media="${id}"]`)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    };
    const s = await panel({ hasKernel: true, answer });
    await hold(s, 'b');
    await hold(s, 'muette');
    await hold(s, 'copie');
    expect(s.kept).toEqual([
      { link: { kind: 'post', id: 'p1', type: 'STORY' }, title: 'À la plage' },
      { link: { kind: 'post', id: 'p3', type: 'STORY' }, title: 'Story' },
    ]);
    expect(s.joined).toEqual([]);
    for (const without of [await panel({ answer }), await panel({ answer, hasKernel: true, keepsLinks: false })]) {
      await hold(without, 'b');
      expect(without.kept).toEqual([]);
    }
  });

  test('un média qui ne descend pas le dit, une liste en panne se redemande', async () => {
    const s = await panel({ fetchPiece: async () => ({ status: 'failed', notice: 'media.viewer.offline' }) });
    await s.press('[data-scene-media="m1"]');
    await s.until('l’échec', () => s.host.querySelector('[role="alert"]')?.textContent === 'Impossible de joindre ce fichier');
    expect(s.joined).toEqual([]);
    const broken = await panel({ answer: () => ({ ok: false, status: 500, error: 'x' }) as never });
    await broken.until('la panne', () => broken.host.textContent?.includes('Impossible de charger tes médias') === true);
    await broken.press('[data-kernel-action="scene-retry"]');
    await broken.until('une seconde demande', () => storyDemands(broken.asked) === 2);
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
      const s = await panel({ answer: stories((path) => (path.includes('cursor=') ? { ok: false, status: 502, error: 'x' } : { ok: true, data: [row('m1')], pagination: { nextCursor: 'c2' } }) as ApiResult<unknown>) });
      await s.until('l’échec', () => s.host.querySelector('[role="alert"]') !== null);
      await act(() => settle(60));
      expect([storyDemands(s.asked), reached.size, s.host.querySelector('[role="alert"]')?.textContent]).toEqual([2, 0, 'Impossible de charger tes médias']);
      await s.press('[data-kernel-action="scene-more"]');
      await s.until('une nouvelle demande', () => storyDemands(s.asked) === 3);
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

  test('une passerelle sans Scènes perd leurs puces et ouvre mes conversations, avec ou sans Kernel (#23089)', async () => {
    const answer = (path: string): ApiResult<unknown> => (path.includes('media-library') ? { ok: false, status: 404, error: 'x' } : { ok: true, data: { attachments: [] } }) as ApiResult<unknown>;
    for (const hasKernel of [true, false]) {
      mediaLibraryAvailability.learnServed();
      const s = await panel({ hasKernel, answer });
      await s.until('les conversations', () => s.host.querySelector('[data-own-search]') !== null);
      expect([filtersOf(s.host), s.host.querySelector('[data-page]')]).toEqual([['conversation', 'media', 'audio', 'document'], null]);
    }
  });

  test('le panneau est l’écran de son onglet, et reprend le focus que la tuile a emporté', async () => {
    const s = await panel({ hasKernel: true });
    const body = s.host.querySelector('[data-own-body]');
    expect(document.activeElement).toBe(body);
    expect([body?.getAttribute('role'), body?.getAttribute('aria-label')]).toEqual(['tabpanel', 'Meeshy']);
    expect([...s.host.querySelectorAll('[data-own-tab]')].map((tab) => tab.getAttribute('aria-controls'))).toEqual([body?.id ?? '', body?.id ?? '']);
  });

  test('c’est le panneau du (+) : la plaque de verre le porte, et le lancé du fil le ferme (#25712, #26167)', async () => {
    const { host } = await panel();
    expect(openComposerPanel(host)?.hasAttribute('data-own-media')).toBe(true);
  });

  test('une page sans tuile qui a une suite charge encore : « Aucun média » ne se dit qu’au bout', async () => {
    const s = await panel({ answer: stories((path) => (path.includes('cursor=') ? { ok: true, data: [] } : { ok: true, data: [], pagination: { nextCursor: 'c2' } }) as ApiResult<unknown>) });
    await s.until('la suite', () => s.host.querySelector('[data-kernel-action="scene-more"]') !== null);
    expect(s.host.textContent).not.toContain('Aucun média');
    await s.press('[data-kernel-action="scene-more"]');
    await s.until('le vide', () => s.host.textContent?.includes('Aucun média dans tes Scènes') === true);
  });
});

const attachment = (id: string, over: Record<string, unknown> = {}) => ({ id, mimeType: 'application/pdf', fileUrl: `2026/12/u/${id}`, thumbnailUrl: null, originalName: `${id}.pdf`, createdAt: '2026-12-02T10:00:00.000Z', senderName: 'Nour', conversationTitle: 'Vacances', ...over });

describe('mes conversations dans l’onglet Meeshy (#23089)', () => {
  const answer = (path: string): ApiResult<unknown> => ({ ok: true, data: path.includes('/attachments/search') ? { attachments: path.includes('family=media') ? [] : [attachment('bail')] } : [] }) as ApiResult<unknown>;

  test('les puces suivent l’ordre des apps ; sans conversation ouverte, aucune puce Liens', async () => {
    expect(filtersOf((await panel()).host)).toEqual(['scene', 'story', 'reel', 'post', 'conversation', 'media', 'audio', 'document']);
  });

  test('un document se joint d’un toucher, sous sa source et lu par son identifiant ; joint, il se retire', async () => {
    const read: string[] = [];
    const s = await panel({ answer, fetchPiece: async (media) => (read.push(media.fileUrl), { status: 'ready', blob: new Blob(['x']), fileName: media.originalName }) });
    await s.press('[data-space-filter="document"]');
    await s.until('sa ligne', () => s.host.querySelector('[data-own-attachment="bail"]') !== null);
    expect(s.host.querySelector('[data-own-attachment="bail"]')?.textContent).toContain('Nour · Vacances');
    await s.press('[data-own-attachment="bail"]');
    await s.until('la pièce jointe', () => s.joined.length === 1);
    expect([read, s.joined[0]?.key, s.joined[0]?.files[0]?.name]).toEqual([['/api/v1/attachments/bail'], 'attachment:bail', 'bail.pdf']);
    const joined = await panel({ answer, attached: ['attachment:bail'] });
    await joined.press('[data-space-filter="document"]');
    await joined.press('[data-own-attachment="bail"]');
    expect([joined.left, joined.joined]).toEqual([['attachment:bail'], []]);
  });

  test('« Conversations » attend un nom, puis cherche dans toutes les familles', async () => {
    const s = await panel({ answer });
    await s.press('[data-space-filter="conversation"]');
    await s.until('l’invite', () => s.host.textContent?.includes('Cherche par nom') === true);
    expect(s.asked.some((path) => path.includes('/attachments/search'))).toBe(false);
    mounter.type(s.host, '[data-own-search]', 'bail');
    await s.until('le résultat', () => s.host.querySelector('[data-own-attachment="bail"]') !== null);
    expect(s.asked.filter((path) => path.includes('/attachments/search'))).toEqual(['/api/v1/attachments/search?limit=30&q=bail']);
    mounter.type(s.host, '[data-own-search]', '');
    await act(() => settle(20));
    expect([s.host.textContent?.includes('Cherche par nom'), s.host.querySelector('[data-own-attachment]') !== null]).toEqual([true, false]);
  });

  test('l’appui long garde dans le Kernel un média d’une conversation ; rien à montrer se dit', async () => {
    const s = await panel({ answer, hasKernel: true });
    await s.press('[data-space-filter="document"]');
    await s.until('sa ligne', () => s.host.querySelector('[data-own-attachment="bail"]') !== null);
    await act(async () => void s.host.querySelector('[data-own-attachment="bail"]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    expect(s.kept.map((request) => 'media' in request && request.media.id)).toEqual(['bail']);
    await s.press('[data-space-filter="media"]');
    await s.until('le vide', () => s.host.textContent?.includes('Rien de ce genre dans tes conversations') === true);
  });

  test('un lien de la conversation ouverte s’écrit dans le message', async () => {
    const written: string[] = [];
    const transport = { request: async ({ path }: HttpRequest) => ({ ok: true, data: path.includes('introuvable') ? [] : [{ id: 'msg', content: 'regarde https://meeshy.me/x', messageType: 'text', sender: { id: 'p1', type: 'user' }, createdAt: '2026-12-02T10:00:00.000Z', conversationId: 'c1' }] }) };
    const s = await panel({ answer, links: { conversationId: 'c1', deps: { source: 'gateway', transport } as never, onLink: (href) => void written.push(href) } });
    await s.press('[data-space-filter="link"]');
    await s.press('[data-own-link]');
    expect(written).toEqual(['https://meeshy.me/x']);
    mounter.type(s.host, '[data-own-search]', 'introuvable');
    await s.until('le vide', () => s.host.querySelector('[data-own-link]') === null);
    mounter.type(s.host, '[data-own-search]', '');
    await act(() => settle(20));
    expect(s.host.querySelector('[data-own-link]') !== null).toBe(true);
  });

  test('« Parcourir les fichiers » joint ce qu’on choisit sur l’appareil ; absent quand rien ne peut partir', async () => {
    const s = await panel();
    const field = s.host.querySelector<HTMLInputElement>('[data-own-browse] input[type="file"]');
    expect([s.host.querySelector('[data-own-browse]')?.textContent, field?.multiple]).toEqual(['Parcourir les fichiers', true]);
    Object.defineProperty(field, 'files', { configurable: true, value: [new File(['x'], 'note.txt')] });
    await act(async () => void field?.dispatchEvent(new Event('change', { bubbles: true })));
    expect(s.joined.map(({ files, key }) => [files[0]?.name, key])).toEqual([['note.txt', undefined]]);
    expect((await panel({ canBrowse: false })).host.querySelector('[data-own-browse]')).toBeNull();
  });
});
