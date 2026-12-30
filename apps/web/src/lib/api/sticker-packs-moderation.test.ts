import { describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from './conversations';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { loadPendingPacks, reviewPack } from './community-packs-moderation';

/**
 * #12382 — LA MODÉRATION DES PACKS DE STICKERS : la file
 * `GET /sticker-packs/pending` et la revue `POST /sticker-packs/:slug/review`
 * du catalogue généré, décodées par `decodePackDetail`. Approuver ou refuser
 * avec une note ≤ 280 ; `403` auto-revue, `404` déjà tranchée et `422`
 * publication refusée restent des échecs transmis, la rangée n’en bouge pas.
 */
const stickerPack = (slug = 'chatons', extra: Record<string, unknown> = {}) => ({
  slug,
  name: 'Chatons',
  description: 'Des chatons',
  author: 'Awa',
  builtin: false,
  status: 'pending',
  itemCount: 2,
  kinds: ['static'],
  coverUrl: null,
  installed: false,
  installCount: 0,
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

describe('loadPendingPacks', () => {
  test('GET /sticker-packs/pending, détail en attente décodé', async () => {
    const { deps, calls } = depsAnswering(() => ok([stickerPack()]));
    const result = await loadPendingPacks(deps);
    expect(calls).toEqual([{ method: 'GET', path: '/api/v1/sticker-packs/pending' }]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toMatchObject([{ slug: 'chatons', author: 'Awa', status: 'pending', itemCount: 2, kinds: ['static'] }]);
      expect(result.data[0]?.items).toEqual([]);
    }
  });

  test('un pack malformé tombe seul ; une erreur est transmise', async () => {
    const { deps } = depsAnswering(() => ok([stickerPack(), { slug: 3 }, null]));
    const result = await loadPendingPacks(deps);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.map((pack) => pack.slug)).toEqual(['chatons']);

    const refused = depsAnswering(() => ({ ok: false, status: 403, error: 'Forbidden', code: 'FORBIDDEN' }));
    expect(await loadPendingPacks(refused.deps)).toMatchObject({ ok: false, status: 403 });
  });
});

describe('reviewPack', () => {
  test('approuver : POST sur la revue du slug, sans note quand elle est absente', async () => {
    const { deps, calls } = depsAnswering(() => ok(stickerPack('chatons', { status: 'approved' })));
    const result = await reviewPack(deps, 'chatons', { decision: 'approve' });
    expect(calls).toEqual([{ method: 'POST', path: '/api/v1/sticker-packs/chatons/review', body: { decision: 'approve' } }]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toMatchObject({ slug: 'chatons', status: 'approved' });
  });

  test('approuver avec note et refuser avec note : la note part, rien d’autre', async () => {
    const approved = depsAnswering(() => ok(stickerPack('chatons', { status: 'approved' })));
    await reviewPack(approved.deps, 'chatons', { decision: 'approve', note: 'Superbe' });
    expect(approved.calls[0]?.body).toEqual({ decision: 'approve', note: 'Superbe' });

    const rejected = depsAnswering(() => ok(stickerPack('chatons', { status: 'rejected' })));
    const result = await reviewPack(rejected.deps, 'chatons', { decision: 'reject', note: 'Trop chargé' });
    expect(rejected.calls[0]).toMatchObject({ method: 'POST', path: '/api/v1/sticker-packs/chatons/review', body: { decision: 'reject', note: 'Trop chargé' } });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.status).toBe('rejected');
  });

  test('refuser sans note : le corps ne porte que la décision', async () => {
    const { deps, calls } = depsAnswering(() => ok(stickerPack('chatons', { status: 'rejected' })));
    await reviewPack(deps, 'chatons', { decision: 'reject' });
    expect(calls[0]?.body).toEqual({ decision: 'reject' });
  });

  test('403 auto-revue, 404 déjà tranchée, 422 publication refusée : transmis tels quels', async () => {
    for (const failure of [
      { ok: false, status: 403, error: 'A moderator cannot review their own sticker pack', code: 'STICKER_PACK_SELF_REVIEW' },
      { ok: false, status: 404, error: 'No sticker pack awaiting review under this name', code: 'STICKER_PACK_NOT_FOUND' },
      { ok: false, status: 422, error: 'Sticker pack not published: refused', code: 'STICKER_PACK_PUBLICATION_REFUSED' },
    ] as const) {
      const { deps } = depsAnswering(() => failure);
      expect(await reviewPack(deps, 'chatons', { decision: 'approve' })).toEqual(failure);
    }
  });
});
