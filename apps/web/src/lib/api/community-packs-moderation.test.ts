import { describe, expect, test } from 'bun:test';

import type { CommunityAppearanceDomain } from '@meeshy/shared/types/community-appearance-pack';

import type { ConversationsDeps } from './conversations';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { communityPacksPendingQueryKey, loadPending, reviewAppearance } from './community-packs-moderation';

/**
 * #12382 — LE PORT DE MODÉRATION DES PACKS COMMUNAUTAIRES D'APPARENCE
 * (wallpaper, avatar-ring, banner) : la file `GET /packs/<domaine>/pending`
 * et la revue `POST /packs/<domaine>/:slug/review` du catalogue généré,
 * décodées par `decodeShopPack(domaine)`. Approuver sans prix rend le pack
 * gratuit : le prix n'est envoyé que quand il est saisi, entier `1..10000`.
 */
const appearance = (_domain: CommunityAppearanceDomain, slug = 'dunes-pack', extra: Record<string, unknown> = {}) => ({
  slug,
  name: 'Dunes',
  description: 'Des dunes',
  author: 'Awa',
  installed: false,
  price: null,
  itemCount: 1,
  coverUrl: null,
  ...extra,
});

const depsAnswering = (answer: (request: HttpRequest) => ApiResult<unknown>): { deps: ConversationsDeps; calls: HttpRequest[] } => {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest) => {
      calls.push(request);
      return answer(request) as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway', transport }, calls };
};

const ok = (data: unknown): ApiResult<unknown> => ({ ok: true, data });

describe('loadPending — la file par domaine', () => {
  for (const [domain, path] of [
    ['wallpaper', '/api/v1/packs/wallpaper/pending'],
    ['avatar-ring', '/api/v1/packs/avatar-ring/pending'],
    ['banner', '/api/v1/packs/banner/pending'],
  ] as const) {
    test(`${domain} : GET ${path}, décodé avec son domaine`, async () => {
      const { deps, calls } = depsAnswering(() => ok([appearance(domain)]));
      const result = await loadPending(deps, domain);
      expect(calls).toEqual([{ method: 'GET', path }]);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.data).toMatchObject([{ slug: 'dunes-pack', domain, author: 'Awa', itemCount: 1, price: null }]);
    });
  }

  test('une entrée malformée tombe seule ; une file vide reste une file vide', async () => {
    const { deps } = depsAnswering(() => ok([appearance('wallpaper'), { slug: 3 }, null, { slug: 'sans-nom' }]));
    const result = await loadPending(deps, 'wallpaper');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.map((pack) => pack.slug)).toEqual(['dunes-pack']);

    const empty = depsAnswering(() => ok([]));
    expect(await loadPending(empty.deps, 'banner')).toEqual({ ok: true, data: [] });
  });

  test('une erreur de la passerelle est transmise, jamais une file vide', async () => {
    const { deps } = depsAnswering(() => ({ ok: false, status: 403, error: 'Forbidden', code: 'FORBIDDEN' }));
    expect(await loadPending(deps, 'avatar-ring')).toMatchObject({ ok: false, status: 403, code: 'FORBIDDEN' });
  });
});

describe('reviewAppearance — approuver et refuser', () => {
  test('approuver avec prix : POST sur la revue du domaine, prix entier transmis', async () => {
    const { deps, calls } = depsAnswering(() => ok(appearance('wallpaper', 'dunes-pack', { price: 40 })));
    const result = await reviewAppearance(deps, 'wallpaper', 'dunes-pack', { decision: 'approve', price: 40 });
    expect(calls).toEqual([{ method: 'POST', path: '/api/v1/packs/wallpaper/dunes-pack/review', body: { decision: 'approve', price: 40 } }]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toMatchObject({ slug: 'dunes-pack', domain: 'wallpaper', price: 40 });
  });

  test('approuver sans prix : aucun prix n’est envoyé (gratuit), la note part si elle est là', async () => {
    const { deps, calls } = depsAnswering(() => ok(appearance('banner', 'rive', { price: null })));
    await reviewAppearance(deps, 'banner', 'rive', { decision: 'approve' });
    expect(calls[0]?.body).toEqual({ decision: 'approve' });

    const noted = depsAnswering(() => ok(appearance('banner', 'rive', { price: null })));
    await reviewAppearance(noted.deps, 'banner', 'rive', { decision: 'approve', note: 'Bienvenue' });
    expect(noted.calls[0]?.body).toEqual({ decision: 'approve', note: 'Bienvenue' });
  });

  test('refuser avec note, et sans note : le corps ne porte que la décision et la note', async () => {
    const { deps, calls } = depsAnswering(() => ok(appearance('avatar-ring', 'orbe')));
    await reviewAppearance(deps, 'avatar-ring', 'orbe', { decision: 'reject', note: 'Trop pâle' });
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/api/v1/packs/avatar-ring/orbe/review', body: { decision: 'reject', note: 'Trop pâle' } });

    const bare = depsAnswering(() => ok(appearance('avatar-ring', 'orbe')));
    await reviewAppearance(bare.deps, 'avatar-ring', 'orbe', { decision: 'reject' });
    expect(bare.calls[0]?.body).toEqual({ decision: 'reject' });
  });

  test('le slug est encodé par le catalogue généré', async () => {
    const { deps, calls } = depsAnswering(() => ok(appearance('banner', 'mon pack')));
    await reviewAppearance(deps, 'banner', 'mon pack', { decision: 'approve', price: 1 });
    expect(calls[0]?.path).toBe('/api/v1/packs/banner/mon%20pack/review');
  });

  test('403 auto-revue, 404 déjà tranchée, 400 corps invalide : l’échec est transmis tel quel', async () => {
    for (const failure of [
      { ok: false, status: 403, error: 'A moderator cannot review their own pack', code: 'APPEARANCE_PACK_SELF_REVIEW' },
      { ok: false, status: 404, error: 'No pack awaiting review under this name', code: 'APPEARANCE_PACK_NOT_FOUND' },
      { ok: false, status: 400, error: 'Invalid review', code: 'VALIDATION_ERROR' },
    ] as const) {
      const { deps } = depsAnswering(() => failure);
      expect(await reviewAppearance(deps, 'wallpaper', 'dunes-pack', { decision: 'approve' })).toEqual(failure);
    }
  });

  test('une réponse de revue illisible est un échec de décodage, pas un pack inventé', async () => {
    const { deps } = depsAnswering(() => ok({ slug: 3 }));
    expect(await reviewAppearance(deps, 'wallpaper', 'dunes-pack', { decision: 'approve' })).toMatchObject({ ok: false, status: 0, code: 'DECODE' });
  });
});

describe('la clé de cache de la file', () => {
  test("chaque domaine a sa clé ['admin', 'packs', domaine, 'pending']", () => {
    for (const domain of ['wallpaper', 'avatar-ring', 'banner'] as const) {
      expect(communityPacksPendingQueryKey(domain)).toEqual(['admin', 'packs', domain, 'pending']);
    }
  });
});
