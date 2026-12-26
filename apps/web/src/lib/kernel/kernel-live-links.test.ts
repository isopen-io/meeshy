import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { settle } from '@/test-support/kernel-bench';

import { cardStateAt, createKernelLiveLinks, refusedState, servedState, type KernelLinkCard } from './kernel-live-links';
import { createKernelLinkReader } from './kernel-link-reader';

type Vectors = {
  readonly now: string;
  readonly served: readonly { readonly label: string; readonly expiresAt: string | null; readonly isMine: boolean; readonly referenceAccess: string | null; readonly expected: string }[];
  readonly refused: readonly { readonly label: string; readonly status: number | null; readonly code: string | null; readonly reason?: string; readonly expected: string }[];
};
const vectors = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../packages/shared/fixtures/kernel-kept-cards.vectors.json', import.meta.url)), 'utf8')) as Vectors;
const NOW = Date.parse(vectors.now);

describe('ce que dit la carte d’un lien gardé (#26059), sur les vecteurs d’iOS et d’Android', () => {
  test('la publication est servie', () => {
    expect(vectors.served.map(({ label, expected: _expected, ...facts }) => [label, servedState(facts, NOW)])).toEqual(vectors.served.map(({ label, expected }) => [label, expected]));
  });

  test('la lecture est refusée : une panne n’est jamais une suppression', () => {
    expect(vectors.refused.map(({ label, status, code, reason }) => [label, refusedState({ status: status ?? 0, code: code ?? undefined, reason })])).toEqual(vectors.refused.map(({ label, expected }) => [label, expected]));
  });
});

const POST = { kind: 'post', id: 'p1', type: 'POST' } as const;
const PICTURE = { id: 'm1', fileUrl: '/m1.jpg', mimeType: 'image/jpeg', originalName: '' };
const shown = (over: Partial<Extract<KernelLinkCard, { state: 'shown' }>> = {}): KernelLinkCard => ({ state: 'shown', title: 'Léa', excerpt: 'Au port', picture: null, ends: null, ...over });

function reading(answers: readonly KernelLinkCard[], pictures: readonly (Blob | null)[] = []) {
  let clock = NOW;
  const asked: string[] = [];
  const cards = [...answers];
  const images = [...pictures];
  const links = createKernelLiveLinks({
    now: () => clock,
    card: async ({ id }) => (asked.push(id), cards.shift() ?? { state: 'unreachable' }),
    picture: async ({ id }) => (asked.push(id), images.shift() ?? null),
  });
  const cardOf = () => links.store.getState()['post:p1'];
  return { links, asked, cardOf, advance: (ms: number) => void (clock += ms) };
}

describe('la lecture en direct d’un lien gardé', () => {
  test('une seule lecture à la fois, puis une minute de repos', async () => {
    const r = reading([shown(), shown({ excerpt: 'Au large' })]);
    r.links.see(POST);
    r.links.see(POST);
    await settle();
    r.links.see(POST);
    expect([r.asked, r.cardOf()?.card]).toEqual([['p1'], shown()]);
    r.advance(60_000);
    r.links.see(POST);
    await settle();
    expect(r.cardOf()?.card).toEqual(shown({ excerpt: 'Au large' }));
  });

  test('une panne ne remplace pas ce qui était lu, et se redemande aussitôt', async () => {
    const r = reading([shown(), { state: 'unreachable' }, { state: 'deleted' }]);
    r.links.see(POST);
    await settle();
    r.advance(60_000);
    r.links.see(POST);
    await settle();
    expect(r.cardOf()?.card).toEqual(shown());
    r.links.see(POST);
    await settle();
    expect(r.cardOf()?.card).toEqual({ state: 'deleted' });
  });

  test('« Réessayer » oublie et relit', async () => {
    const r = reading([{ state: 'unavailable' }, shown()]);
    r.links.see(POST);
    await settle();
    r.links.retry(POST);
    expect(r.cardOf()?.card).toBeNull();
    await settle();
    expect(r.cardOf()?.card).toEqual(shown());
  });

  test('« Réessayer » touché pendant une relecture qui échoue : la panne se dit encore', async () => {
    const r = reading([{ state: 'unreachable' }, { state: 'unreachable' }, shown()]);
    r.links.see(POST);
    await settle();
    r.links.see(POST);
    r.links.retry(POST);
    await settle();
    expect(r.cardOf()?.card).toEqual({ state: 'unreachable' });
    r.links.retry(POST);
    await settle();
    expect(r.cardOf()?.card).toEqual(shown());
  });

  test('l’image suit la carte ; manquée, la carte se relit à sa prochaine apparition', async () => {
    const image = new Blob(['octets']);
    const r = reading([shown({ picture: PICTURE }), shown({ picture: PICTURE }), shown({ picture: PICTURE })], [null, image]);
    r.links.see(POST);
    await settle();
    expect(r.cardOf()?.picture).toBeNull();
    r.links.see(POST);
    await settle();
    expect(r.cardOf()?.picture).toBe(image);
    r.advance(60_000);
    r.links.see(POST);
    await settle();
    expect([r.cardOf()?.picture === image, r.asked]).toEqual([true, ['p1', 'm1', 'p1', 'm1', 'p1']]);
  });

  test('l’image d’une communauté change sans changer d’identifiant : la carte montre la nouvelle', async () => {
    const [before, after] = [new Blob(['avant']), new Blob(['après'])];
    const r = reading([shown({ picture: PICTURE }), shown({ picture: { ...PICTURE, fileUrl: '/m2.jpg' } })], [before, after]);
    r.links.see(POST);
    await settle();
    r.advance(60_000);
    r.links.see(POST);
    await settle();
    expect(r.cardOf()?.picture).toBe(after);
  });

  test('une échéance se juge à son instant, sans relire', () => {
    const card = shown({ ends: { atMs: NOW + 1, then: 'opensElsewhere' } });
    expect([cardStateAt(card, NOW), cardStateAt(card, NOW + 1)]).toEqual(['shown', 'opensElsewhere']);
  });

  test('le Kernel se referme : plus rien en mémoire, et la réponse en route est jetée', async () => {
    const r = reading([shown(), shown()]);
    r.links.see(POST);
    r.links.leave();
    await settle();
    expect(r.links.store.getState()).toEqual({});
  });
});

describe('ce que la passerelle sert devient une carte', () => {
  const reader = (answer: ApiResult<unknown>, viewerId = 'moi') => {
    const sent: HttpRequest[] = [];
    const transport = { request: async <T,>(request: HttpRequest) => (sent.push(request), answer as ApiResult<T>) };
    const links = createKernelLinkReader({ source: 'gateway', transport: transport as never, viewerId: () => viewerId, now: () => NOW });
    return { sent, read: (link: Parameters<typeof links.card>[0], languages: readonly string[] = []) => links.card(link, { languages, signal: new AbortController().signal }) };
  };
  const post = { id: 'p1', type: 'POST', createdAt: '2026-12-20T10:00:00.000Z', content: 'Au port\nce matin', originalLanguage: 'fr', translations: { en: { text: 'At the harbour' } }, author: { id: 'lea', displayName: 'Léa' }, media: [{ id: 'm1', mimeType: 'image/jpeg', fileUrl: '/api/v1/attachments/file/m1.jpg', thumbnailUrl: '/api/v1/attachments/file/m1-mini.jpg' }] };

  test('le nom de l’auteur, un extrait sur une ligne, sa vignette ; rien ne se garde sur le disque', async () => {
    const { read, sent } = reader({ ok: true, data: post });
    const card = await read(POST);
    expect(card).toMatchObject({ state: 'shown', title: 'Léa', excerpt: 'Au port ce matin', ends: null });
    expect(card.state === 'shown' && card.picture?.fileUrl.endsWith('m1-mini.jpg')).toBe(true);
    expect(sent.map(({ method, cache, path }) => [method, cache, path.endsWith('/posts/p1')])).toEqual([['GET', 'no-store', true]]);
  });

  test('le texte suit les langues que l’écran montre', async () => {
    expect(await reader({ ok: true, data: post }).read(POST, ['en'])).toMatchObject({ excerpt: 'At the harbour' });
  });

  test('échue : « Ouvrir » si j’y suis nommé, indisponible sinon ; la mienne reste', async () => {
    const story = { ...post, type: 'STORY', expiresAt: '2026-12-22T10:00:00.000Z' };
    expect(await reader({ ok: true, data: { ...story, referenceAccess: 'granted' } }).read(POST)).toEqual({ state: 'opensElsewhere' });
    expect(await reader({ ok: true, data: story }).read(POST)).toEqual({ state: 'unavailable' });
    expect(await reader({ ok: true, data: story }, 'lea').read(POST)).toMatchObject({ state: 'shown', ends: null });
  });

  test('à échoir : la carte sait quand, et ce qu’elle dira', async () => {
    const story = { ...post, type: 'STORY', expiresAt: '2026-12-24T10:00:00.000Z' };
    expect(await reader({ ok: true, data: story }).read(POST)).toMatchObject({ state: 'shown', ends: { atMs: Date.parse('2026-12-24T10:00:00.000Z'), then: 'unavailable' } });
  });

  test('supprimée, refusée, illisible', async () => {
    expect(await reader({ ok: false, status: 404, error: 'x', code: 'POST_DELETED' }).read(POST)).toEqual({ state: 'deleted' });
    expect(await reader({ ok: false, status: 0, error: 'x' }).read(POST)).toEqual({ state: 'unreachable' });
    expect(await reader({ ok: true, data: null }).read(POST)).toEqual({ state: 'unreachable' });
  });

  test('une communauté se lit de même', async () => {
    const community = { id: 'c1', identifier: 'photo', name: 'Photographes', description: 'Le dimanche', avatar: '/api/v1/attachments/file/a.jpg', banner: null, isPrivate: false, createdBy: 'lea', memberCount: 3, conversationCount: 1 };
    const { read, sent } = reader({ ok: true, data: community });
    expect(await read({ kind: 'community', id: 'c1' })).toMatchObject({ state: 'shown', title: 'Photographes', excerpt: 'Le dimanche', picture: { fileUrl: '/api/v1/attachments/file/a.jpg' } });
    expect(sent[0]?.cache).toBe('no-store');
    expect(await reader({ ok: false, status: 403, error: 'x' }).read({ kind: 'community', id: 'c1' })).toEqual({ state: 'unavailable' });
  });
});

describe('l’image d’un lien gardé', () => {
  const picture = (body: BlobPart, type: string) => {
    const links = createKernelLinkReader({ source: 'gateway', transport: {} as never, viewerId: () => null, fetchImpl: (async () => new Response(new Blob([body]), { headers: { 'content-type': type } })) as unknown as typeof fetch });
    return links.picture({ ...PICTURE, fileUrl: 'https://media.invalid/m1' }, new AbortController().signal);
  };

  test('une image servie se montre, sous son type', async () => {
    expect((await picture('octets', 'image/png'))?.type).toBe('image/png');
  });

  test('ce qui n’est pas une image ne se montre pas, ni un dessin qui peut agir', async () => {
    expect([await picture('<p>', 'text/html'), await picture('<svg/>', 'image/svg+xml')]).toEqual([null, null]);
  });

  test('trop lourde pour rester en mémoire, comme sur iOS : elle ne se montre pas', async () => {
    expect(await picture(new Uint8Array((32 << 20) + 1), 'image/png')).toBeNull();
  });
});
