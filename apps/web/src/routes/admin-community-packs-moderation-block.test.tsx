import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadAdminInterfaceCatalog } from '@/lib/i18n-admin-catalog';
import { communityPacksModerationText, communityPacksModerationTextKeysOf, type CommunityPacksModerationTextKey } from '@/lib/community-packs/moderation-texts';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { patchGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { leaveReadsOffline } from '@/test-support/real-gateway-guard';

import AdminCommunityPacksModerationBlock, { AdminCommunityPacksModerationPanel } from './admin-community-packs-moderation-block';

leaveReadsOffline('/me/permissions');

/**
 * #12382 — LA MODÉRATION DES PACKS COMMUNAUTAIRES, DOMAINE PAR DOMAINE :
 * stickers, wallpaper, avatar-ring et banner, une file et une requête par
 * domaine. Approuver part aussitôt (avec prix pour l'apparence, jamais pour
 * les stickers) ; refuser se confirme. `403`/`404`/`422` (et `400` pour
 * l'apparence) se disent par `role="alert"` sans retirer la rangée ; un
 * succès invalide le seul domaine tranché. Hors ligne, les gestes se ferment.
 *
 * Ancres attendues : section `[data-community-packs-domain="<domaine>"]`,
 * rangée `[data-community-pack-pending="<domaine>:<slug>"]`, gestes
 * `[data-community-pack-approve|reject="<domaine>:<slug>"]`, refus
 * `[data-community-pack-refusal="<cause>"]`, vide
 * `[data-community-pack-pending-empty="<domaine>"]`, erreur
 * `[data-community-pack-domain-error="<domaine>"]` (kit : `[data-admin-retry]`).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadAdminInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 60 && !ready(); i += 1) await act(settle);
  expect(ready()).toBe(true);
};

type DomainId = 'sticker' | 'wallpaper' | 'avatar-ring' | 'banner';

const appearancePack = (domain: Exclude<DomainId, 'sticker'>, slug: string, extra: Record<string, unknown> = {}) => ({
  slug,
  name: `${domain} ${slug}`,
  description: '',
  author: 'awa',
  installed: false,
  price: null,
  itemCount: 1,
  coverUrl: null,
  ...extra,
});

const stickerPack = (slug: string, extra: Record<string, unknown> = {}) => ({
  slug,
  name: `Stickers ${slug}`,
  description: '',
  author: 'awa',
  builtin: false,
  status: 'pending',
  itemCount: 2,
  kinds: ['static'],
  coverUrl: null,
  installed: false,
  installCount: 0,
  ...extra,
});

const slugOf = (row: unknown): string | null =>
  typeof row === 'object' && row !== null && 'slug' in row && typeof row.slug === 'string' ? row.slug : null;

const domainOfPath = (path: string): DomainId => {
  if (path.startsWith('/api/v1/sticker-packs/')) return 'sticker';
  const match = /^\/api\/v1\/packs\/([^/]+)\//.exec(path);
  return (match?.[1] as DomainId | undefined) ?? 'wallpaper';
};

const slugOfPath = (path: string): string => {
  const parts = path.split('/').filter(Boolean);
  return decodeURIComponent(parts[parts.length - 2] ?? '');
};

type Router = (request: HttpRequest) => ApiResult<unknown> | undefined;

const gateway = (route: Router = () => undefined, initial: Partial<Record<DomainId, readonly unknown[]>> = {}) => {
  const calls: HttpRequest[] = [];
  const pendingState: Record<DomainId, readonly unknown[]> = {
    sticker: [stickerPack('chatons')],
    wallpaper: [appearancePack('wallpaper', 'dunes')],
    'avatar-ring': [appearancePack('avatar-ring', 'orbe')],
    banner: [appearancePack('banner', 'rive')],
    ...initial,
  };
  const transport = {
    request: async <T,>(request: HttpRequest) => {
      calls.push(request);
      const answered = route(request);
      if (answered !== undefined) return answered as ApiResult<T>;
      if (request.method === 'GET' && request.path.endsWith('/pending')) {
        return { ok: true, data: [...pendingState[domainOfPath(request.path)]] } as ApiResult<T>;
      }
      if (request.method === 'POST' && request.path.endsWith('/review')) {
        const domain = domainOfPath(request.path);
        const slug = slugOfPath(request.path);
        pendingState[domain] = pendingState[domain].filter((row) => slugOf(row) !== slug);
        const body = request.body as { decision?: string; price?: number } | undefined;
        const data =
          domain === 'sticker'
            ? stickerPack(slug, { status: body?.decision === 'approve' ? 'approved' : 'rejected' })
            : appearancePack(domain, slug, { price: body?.price ?? null });
        return { ok: true, data } as ApiResult<T>;
      }
      return { ok: true, data: [] } as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { calls, deps: { source: 'gateway' as const, transport } };
};

const announced: { readonly message: string; readonly tone: string }[] = [];
const said = (done: 'approved' | 'rejected') => announced.some((entry) => entry.message === communityPacksModerationText('fr', `done.${done}` as CommunityPacksModerationTextKey) && entry.tone === 'neutral');

const mount = (deps: ReturnType<typeof gateway>['deps']) => {
  announced.length = 0;
  return mounter.mount(
    <QueryClientProvider client={new QueryClient()}>
      <AdminCommunityPacksModerationPanel language="fr" deps={deps} onAnnounce={(message, tone = 'neutral') => announced.push({ message, tone })} />
    </QueryClientProvider>,
  );
};

const row = (host: ParentNode, domain: DomainId, slug: string) => host.querySelector(`[data-community-pack-pending="${domain}:${slug}"]`);
const approveOf = (host: ParentNode, domain: DomainId, slug: string) => host.querySelector<HTMLElement>(`[data-community-pack-approve="${domain}:${slug}"]`);
const rejectOf = (host: ParentNode, domain: DomainId, slug: string) => host.querySelector<HTMLElement>(`[data-community-pack-reject="${domain}:${slug}"]`);
const pendingCalls = (calls: readonly HttpRequest[], path: string) => calls.filter((call) => call.method === 'GET' && call.path === path).length;
const confirmer = () => document.querySelector<HTMLButtonElement>('[data-admin-confirm] [data-admin-action="confirm"]');

const type = async (input: HTMLInputElement | null, value: string) => {
  typeInto(input, value);
  await act(settle);
};

describe('AdminCommunityPacksModerationPanel — une file par domaine', () => {
  test('les quatre files, une requête par domaine', async () => {
    const { calls, deps } = gateway();
    const host = await mount(deps);
    await until(() => row(host, 'sticker', 'chatons') !== null && row(host, 'wallpaper', 'dunes') !== null && row(host, 'avatar-ring', 'orbe') !== null && row(host, 'banner', 'rive') !== null);
    expect(row(host, 'sticker', 'chatons')?.textContent).toContain('Stickers chatons');
    expect(calls.filter((call) => call.method === 'GET').map((call) => call.path).sort()).toEqual([
      '/api/v1/packs/avatar-ring/pending',
      '/api/v1/packs/banner/pending',
      '/api/v1/packs/wallpaper/pending',
      '/api/v1/sticker-packs/pending',
    ]);
  });

  test('approuver un sticker part aussitôt et retire la rangée, le seul domaine relu', async () => {
    const { calls, deps } = gateway();
    const host = await mount(deps);
    await until(() => row(host, 'sticker', 'chatons') !== null);
    await mounter.click(approveOf(host, 'sticker', 'chatons'));
    await until(() => said('approved') && row(host, 'sticker', 'chatons') === null);
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({ path: '/api/v1/sticker-packs/chatons/review', body: { decision: 'approve' } });
    expect(pendingCalls(calls, '/api/v1/sticker-packs/pending')).toBe(2);
    expect(pendingCalls(calls, '/api/v1/packs/wallpaper/pending')).toBe(1);
    expect(pendingCalls(calls, '/api/v1/packs/avatar-ring/pending')).toBe(1);
    expect(pendingCalls(calls, '/api/v1/packs/banner/pending')).toBe(1);
  });

  test('approuver un fond avec note et prix ; sans prix, le corps n’en porte pas', async () => {
    const { calls, deps } = gateway();
    const host = await mount(deps);
    await until(() => row(host, 'wallpaper', 'dunes') !== null);
    await type(row(host, 'wallpaper', 'dunes')?.querySelector('input[name="note"]') ?? null, 'Accrocheur');
    await type(row(host, 'wallpaper', 'dunes')?.querySelector('input[name="price"]') ?? null, '40');
    await mounter.click(approveOf(host, 'wallpaper', 'dunes'));
    await until(() => said('approved'));
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({ path: '/api/v1/packs/wallpaper/dunes/review', body: { decision: 'approve', note: 'Accrocheur', price: 40 } });

    mounter.unmountAll();
    const free = gateway();
    const host2 = await mount(free.deps);
    await until(() => row(host2, 'banner', 'rive') !== null);
    await mounter.click(approveOf(host2, 'banner', 'rive'));
    await until(() => said('approved'));
    expect(free.calls.find((call) => call.method === 'POST')?.body).toEqual({ decision: 'approve' });
  });

  test('les stickers n’ont pas de champ prix ; l’apparence l’a, et la note est partout', async () => {
    const { deps } = gateway();
    const host = await mount(deps);
    await until(() => row(host, 'sticker', 'chatons') !== null && row(host, 'wallpaper', 'dunes') !== null);
    expect(row(host, 'sticker', 'chatons')?.querySelector('input[name="price"]')).toBeNull();
    expect(row(host, 'wallpaper', 'dunes')?.querySelector('input[name="price"]')).not.toBeNull();
    expect(row(host, 'sticker', 'chatons')?.querySelector('input[name="note"]')).not.toBeNull();
    expect(row(host, 'banner', 'rive')?.querySelector('input[name="note"]')).not.toBeNull();
  });

  test('refuser se confirme : rien ne part avant la feuille, puis la rangée sort', async () => {
    const { calls, deps } = gateway();
    const host = await mount(deps);
    await until(() => row(host, 'avatar-ring', 'orbe') !== null);
    await type(row(host, 'avatar-ring', 'orbe')?.querySelector('input[name="note"]') ?? null, 'Trop pâle');
    await mounter.click(rejectOf(host, 'avatar-ring', 'orbe'));
    await until(() => confirmer() !== null);
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    await mounter.click(confirmer());
    await until(() => said('rejected') && row(host, 'avatar-ring', 'orbe') === null);
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({ path: '/api/v1/packs/avatar-ring/orbe/review', body: { decision: 'reject', note: 'Trop pâle' } });
  });

  test('refuser sans note : le corps ne porte que la décision', async () => {
    const { calls, deps } = gateway();
    const host = await mount(deps);
    await until(() => row(host, 'banner', 'rive') !== null);
    await mounter.click(rejectOf(host, 'banner', 'rive'));
    await until(() => confirmer() !== null);
    await mounter.click(confirmer());
    await until(() => said('rejected'));
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ decision: 'reject' });
  });

  test('un prix hors 1..10000 ou une note de plus de 280 caractères ne part pas', async () => {
    for (const price of ['0', '10001']) {
      const { calls, deps } = gateway();
      const host = await mount(deps);
      await until(() => row(host, 'wallpaper', 'dunes') !== null);
      await type(row(host, 'wallpaper', 'dunes')?.querySelector('input[name="price"]') ?? null, price);
      await mounter.click(approveOf(host, 'wallpaper', 'dunes'));
      await until(() => row(host, 'wallpaper', 'dunes')?.querySelector('[data-community-pack-refusal="invalid"]') !== null);
      expect(calls.some((call) => call.method === 'POST')).toBe(false);
      expect(row(host, 'wallpaper', 'dunes')).not.toBeNull();
      mounter.unmountAll();
    }
    const { calls, deps } = gateway();
    const host = await mount(deps);
    await until(() => row(host, 'sticker', 'chatons') !== null);
    await type(row(host, 'sticker', 'chatons')?.querySelector('input[name="note"]') ?? null, 'x'.repeat(281));
    await mounter.click(approveOf(host, 'sticker', 'chatons'));
    await until(() => row(host, 'sticker', 'chatons')?.querySelector('[data-community-pack-refusal="invalid"]') !== null);
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  for (const [name, domain, slug, failure, refusal] of [
    ['403 auto-revue (stickers)', 'sticker', 'chatons', { ok: false, status: 403, error: 'x', code: 'STICKER_PACK_SELF_REVIEW' }, 'self-review'],
    ['422 publication refusée (stickers)', 'sticker', 'chatons', { ok: false, status: 422, error: 'x', code: 'STICKER_PACK_PUBLICATION_REFUSED' }, 'publication-refused'],
    ['404 déjà tranchée (apparence)', 'wallpaper', 'dunes', { ok: false, status: 404, error: 'x', code: 'APPEARANCE_PACK_NOT_FOUND' }, 'not-found'],
    ['400 corps invalide (apparence)', 'banner', 'rive', { ok: false, status: 400, error: 'x', code: 'VALIDATION_ERROR' }, 'invalid'],
  ] as const) {
    test(`${name} : refus lu par role="alert", rangée conservée`, async () => {
      const { deps } = gateway((request) => (request.method === 'POST' ? failure : undefined));
      const host = await mount(deps);
      await until(() => row(host, domain, slug) !== null);
      await mounter.click(approveOf(host, domain, slug));
      await until(() => row(host, domain, slug)?.querySelector(`[data-community-pack-refusal="${refusal}"]`) !== null);
      const alert = row(host, domain, slug)?.querySelector(`[data-community-pack-refusal="${refusal}"]`);
      expect(alert?.getAttribute('role')).toBe('alert');
      expect(alert?.textContent).toBe(communityPacksModerationText('fr', `refusal.${refusal}` as CommunityPacksModerationTextKey));
      expect(announced.at(-1)).toEqual({ message: communityPacksModerationText('fr', `refusal.${refusal}` as CommunityPacksModerationTextKey), tone: 'error' });
      expect(row(host, domain, slug)).not.toBeNull();
    });
  }

  test('vide par domaine : chaque file dit qu’elle est vide, dans son domaine', async () => {
    const { deps } = gateway(() => undefined, { sticker: [], wallpaper: [], 'avatar-ring': [], banner: [] });
    const host = await mount(deps);
    for (const domain of ['sticker', 'wallpaper', 'avatar-ring', 'banner'] as const) {
      await until(() => host.querySelector(`[data-community-pack-pending-empty="${domain}"]`) !== null);
      expect(host.querySelector(`[data-community-pack-pending-empty="${domain}"]`)?.textContent).toContain(communityPacksModerationText('fr', 'pendingEmpty'));
    }
  });

  test('chargement par domaine : squelette occupé, jamais « vide »', async () => {
    const { deps } = gateway(() => new Promise(() => undefined) as unknown as ApiResult<unknown>);
    const host = await mount(deps);
    await until(() => host.querySelector('[data-community-packs-domain="wallpaper"] [aria-busy="true"]') !== null);
    expect(host.querySelector('[data-community-pack-pending-empty="wallpaper"]')).toBeNull();
    expect(host.querySelector('[data-community-pack-pending-empty="sticker"]')).toBeNull();
  });

  test('l’erreur d’un domaine est isolée et son « Réessayer » relit ce domaine seul', async () => {
    let failing = true;
    const { calls, deps } = gateway((request) => (failing && request.path === '/api/v1/packs/wallpaper/pending' ? { ok: false, status: 500, error: 'panne' } : undefined));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-community-pack-domain-error="wallpaper"] [data-admin-error] [data-admin-retry]') !== null);
    expect(row(host, 'sticker', 'chatons')).not.toBeNull();
    expect(host.querySelector('[data-community-pack-pending-empty="wallpaper"]')).toBeNull();
    failing = false;
    await mounter.click(host.querySelector<HTMLElement>('[data-community-pack-domain-error="wallpaper"] [data-admin-retry]'));
    await until(() => row(host, 'wallpaper', 'dunes') !== null);
    expect(pendingCalls(calls, '/api/v1/packs/wallpaper/pending')).toBe(2);
    expect(pendingCalls(calls, '/api/v1/sticker-packs/pending')).toBe(1);
  });

  test('hors ligne, tous les gestes se ferment', async () => {
    const { deps } = gateway();
    const host = await mount(deps);
    await until(() => row(host, 'banner', 'rive') !== null);
    expect(approveOf(host, 'sticker', 'chatons') as HTMLButtonElement).toBeTruthy();
    expect((approveOf(host, 'sticker', 'chatons') as unknown as HTMLButtonElement).disabled).toBe(false);
    const rendreOnLine = patchGlobal(navigator, 'onLine', { value: false, configurable: true });
    try {
      await act(async () => {
        window.dispatchEvent(new Event('offline'));
      });
      for (const [domain, slug] of [
        ['sticker', 'chatons'],
        ['wallpaper', 'dunes'],
        ['avatar-ring', 'orbe'],
        ['banner', 'rive'],
      ] as const) {
        expect((approveOf(host, domain, slug) as unknown as HTMLButtonElement).disabled).toBe(true);
        expect((rejectOf(host, domain, slug) as unknown as HTMLButtonElement).disabled).toBe(true);
      }
    } finally {
      rendreOnLine();
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
    }
  });

  test('le contenu d’un contour se voit avant de trancher, lu dans son contrat à la demande', async () => {
    const contractJson = JSON.stringify({ domain: 'avatar-ring', rings: [{ key: 'anneau', stroke: { style: 'solid', width: 0.05, colors: ['#112233'] } }] });
    const { calls, deps } = gateway((request) => (request.path === '/api/v1/packs/avatar-ring/orbe/contract' ? { ok: true, data: { contractSchema: 1, contractJson, sha256: 'x' } } : undefined));
    const host = await mount(deps);
    await until(() => row(host, 'avatar-ring', 'orbe') !== null);
    expect(calls.some((call) => call.path.endsWith('/contract'))).toBe(false);
    await mounter.click(host.querySelector<HTMLElement>('[data-community-pack-preview-open="avatar-ring:orbe"]'));
    await until(() => host.querySelector('[data-community-pack-preview="orbe"] [aria-label="anneau"]') !== null);
  });

  test('un contrat illisible se dit et se relit ; la rangée garde ses gestes', async () => {
    const { deps } = gateway((request) => (request.path.endsWith('/contract') ? { ok: true, data: { contractJson: '{' } } : undefined));
    const host = await mount(deps);
    await until(() => row(host, 'banner', 'rive') !== null);
    await mounter.click(host.querySelector<HTMLElement>('[data-community-pack-preview-open="banner:rive"]'));
    await until(() => row(host, 'banner', 'rive')?.querySelector('[data-admin-error] [data-admin-retry]') !== null);
    expect(approveOf(host, 'banner', 'rive')).not.toBeNull();
  });

  test('les stickers d’un pack se voient sans autre requête', async () => {
    const item = { key: 'miaou', title: 'Miaou', emoji: '🐱', kind: 'static', mimeType: 'image/webp', fileUrl: '/api/v1/attachments/file/miaou.webp', width: 320, height: 320 };
    const { deps } = gateway(() => undefined, { sticker: [stickerPack('chatons', { items: [item] })] });
    const host = await mount(deps);
    await until(() => row(host, 'sticker', 'chatons') !== null);
    await mounter.click(host.querySelector<HTMLElement>('[data-community-pack-preview-open="sticker:chatons"]'));
    expect(host.querySelector('[data-community-pack-preview="chatons"] [aria-label="Miaou"] img')).not.toBeNull();
  });

  test('le bloc par défaut porte son ancre, sans titre redondant', async () => {
    const { deps } = gateway();
    const host = await mounter.mount(
      <QueryClientProvider client={new QueryClient()}>
        <AdminCommunityPacksModerationBlock language="fr" deps={deps} onAnnounce={() => undefined} />
      </QueryClientProvider>,
    );
    await until(() => row(host, 'sticker', 'chatons') !== null);
    expect(host.querySelector('[data-admin-community-packs-moderation-block]')).not.toBeNull();
    expect(host.querySelector('h2')).toBeNull();
  });

  test('les textes existent dans les quatre langues de l’administration', () => {
    const source = [...communityPacksModerationTextKeysOf('fr')].sort();
    for (const language of ['en', 'es', 'pt'] as const) expect([...communityPacksModerationTextKeysOf(language)].sort()).toEqual(source);
  });
});
