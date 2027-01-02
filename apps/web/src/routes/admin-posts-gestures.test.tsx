import { act } from 'react';
import { describe, expect, test } from 'bun:test';

import type { AdminDeps } from '@/lib/api/admin';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { createRouter, navigate } from '@/lib/router';
import { adminIdentityFixture } from '@/test-support/admin-assertions';
import { setupAdminKitTests } from '@/test-support/admin-harness';
import { resultatServi } from '@/test-support/served-pagination';

import { AdminPostsPanel } from './admin-posts';

/**
 * **DEPUIS LA LISTE DES PUBLICATIONS, UN GESTE** (#10392) — hors ligne, remise en ligne
 * et audience, sans ouvrir la fiche : un appui, une confirmation, l'effet immédiat sur
 * la ligne, défait si la passerelle refuse.
 */
const { mount, mounter } = setupAdminKitTests({ languages: ['fr'] });
const BIGBOSS = adminIdentityFixture({ role: 'BIGBOSS' });
const ADMIN = adminIdentityFixture({ role: 'ADMIN' });
const ID = (n: number) => `64f1c2a9e8b7d6c5b4a3928${n}`;
const NOW = new Date('2026-10-12T12:00:00.000Z');
const awa = { id: ID(9), username: 'awa', displayName: 'Awa Diop', avatar: null };

const post = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: ID(n),
  type: 'POST',
  visibility: 'PUBLIC',
  content: `Texte ${n}`,
  deletedAt: null,
  expiresAt: null,
  moderationHiddenAt: null,
  moderationPriorVisibility: null,
  likeCount: 2,
  commentCount: 0,
  viewCount: 0,
  createdAt: '2026-10-12T09:00:00.000Z',
  author: awa,
  media: [],
  ...overrides,
});

const PAGE = [post(1), post(2, { visibility: 'PRIVATE', moderationHiddenAt: '2026-10-11T00:00:00.000Z', moderationPriorVisibility: 'FRIENDS' }), post(3, { deletedAt: '2026-10-11T00:00:00.000Z' })];

type Reply = (req: HttpRequest) => ApiResult<unknown> | Promise<ApiResult<unknown>>;

const view = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: ID(n),
  state: 'offline',
  visibility: 'PRIVATE',
  moderationHiddenAt: NOW.toISOString(),
  moderationPriorVisibility: 'PUBLIC',
  updatedAt: NOW.toISOString(),
  ...overrides,
});

const listOrStats = (req: HttpRequest, rows: readonly unknown[]): ApiResult<unknown> =>
  (req.path.split('?')[0] ?? '').endsWith('/stats')
    ? resultatServi({ success: true, data: { total: 3, deleted: 1, byType: {}, topAuthors: [], trending: [] } })
    : resultatServi({ success: true, data: rows, pagination: { total: 3, offset: 0, limit: 20, hasMore: false } });

/** Le serveur factice APPLIQUE ce qu'il répond : la relecture qui suit le geste sert la ligne changée. */
const served = (rows: readonly Record<string, unknown>[], answer: ApiResult<unknown>): readonly Record<string, unknown>[] => {
  if (!answer.ok) return rows;
  const changed = answer.data as Record<string, unknown>;
  return rows.map((row) => (row.id === changed.id ? { ...row, visibility: changed.visibility, moderationHiddenAt: changed.moderationHiddenAt, moderationPriorVisibility: changed.moderationPriorVisibility } : row));
};

async function ouvrir(gesture: Reply, identity = BIGBOSS, url = '/admin/posts') {
  const calls: HttpRequest[] = [];
  let rows: readonly Record<string, unknown>[] = PAGE;
  const transport: AdminDeps['transport'] = Object.assign(async () => ({ ok: false as const, status: 0, error: 'jamais appelé' }), {
    request: async <T,>(req: HttpRequest): Promise<ApiResult<T>> => {
      calls.push(req);
      if (req.method !== 'POST') return listOrStats(req, rows) as ApiResult<T>;
      const answer = await gesture(req);
      rows = served(rows, answer);
      return answer as ApiResult<T>;
    },
  });
  const deps = { source: 'gateway', transport } satisfies AdminDeps;
  const screen = async () => ({ default: () => <AdminPostsPanel language="fr" deps={deps} now={NOW} /> });
  const { Router } = createRouter({ adminPosts: { pattern: '/admin/posts', screen }, adminPost: { pattern: '/admin/posts/$post', screen } }, () => <p>absent</p>);
  navigate(url, true);
  const host = await mount(<Router wrap={(children) => children} skeleton={null} />, identity);
  for (let attempt = 0; attempt < 30 && host.querySelector('[data-admin-list]') === null; attempt += 1) await mounter.settle();
  await mounter.settle();
  return { host, calls };
}

const click = async (element: Element | null) => {
  await act(async () => (element as HTMLElement | null)?.click());
  await mounter.settle();
};
const gestures = (host: ParentNode, n: number) => host.querySelector(`[data-admin-post-gestures="${ID(n)}"]`);
const stateText = (host: ParentNode, n: number) => host.querySelector(`[data-admin-row="${ID(n)}"]`)?.textContent ?? '';
const confirmer = () => document.querySelector<HTMLButtonElement>('[data-admin-action="confirm"]');
const posts = (calls: readonly HttpRequest[]) => calls.filter((call) => call.method === 'POST');
const menu = async (host: ParentNode, n: number) => {
  await click(gestures(host, n)?.querySelector('[data-admin-overflow]') ?? null);
  return [...document.querySelectorAll<HTMLButtonElement>('[data-admin-overflow-sheet] [data-admin-post-gesture]')];
};
const itemsOf = (items: readonly HTMLButtonElement[]) => items.map((item) => [item.getAttribute('data-admin-post-gesture'), item.getAttribute('data-admin-post-audience') ?? ''].filter(Boolean).join(':'));
const closeMenu = () => click(document.querySelector('[data-sheet-close]'));
const pick = async (host: ParentNode, n: number, gesture: string, audience?: string) => {
  const items = await menu(host, n);
  await click(items.find((item) => item.getAttribute('data-admin-post-gesture') === gesture && (audience === undefined || item.getAttribute('data-admin-post-audience') === audience)) ?? null);
};

describe('les gestes d’une publication, depuis la liste', () => {
  test('au repos, la ligne ne porte aucun geste en clair : un seul ⋯ par publication, jamais vingt boutons rouges (#25402)', async () => {
    const { host } = await ouvrir(() => ({ ok: true, data: view(1) }));
    expect(gestures(host, 1)?.querySelectorAll('[data-admin-post-gesture]')).toHaveLength(0);
    expect(gestures(host, 1)?.querySelectorAll('[data-admin-overflow]')).toHaveLength(1);
    expect(gestures(host, 1)?.querySelector('[data-admin-overflow]')?.getAttribute('aria-label')).toBe('Gestes sur cette publication');
  });

  test('une publiée offre l’audience puis « Mettre hors ligne » en dernier ; une hors ligne, « Remettre en ligne » ; une supprimée, rien', async () => {
    const { host } = await ouvrir(() => ({ ok: true, data: view(1) }));
    const first = await menu(host, 1);
    expect(itemsOf(first)).toEqual(['set-visibility:ACQUAINTANCES', 'set-visibility:FRIENDS', 'set-visibility:CLOSE', 'set-visibility:BLOOD', 'set-visibility:COMMUNITY', 'set-visibility:PRIVATE', 'take-offline']);
    expect(first.at(-1)?.style.color).toBe('var(--color-danger)');
    await closeMenu();
    expect(itemsOf(await menu(host, 2))).toEqual(['restore', 'set-visibility:FRIENDS', 'set-visibility:CLOSE', 'set-visibility:BLOOD', 'set-visibility:PRIVATE']);
    await closeMenu();
    expect(gestures(host, 3)).toBeNull();
    expect(stateText(host, 2)).toContain('Hors ligne');
  });

  test('mettre hors ligne en deux gestes (rang souverain) : la ligne le dit tout de suite, la passerelle reçoit le geste', async () => {
    let release: (value: ApiResult<unknown>) => void = () => undefined;
    const answer = new Promise<ApiResult<unknown>>((resolve) => {
      release = resolve;
    });
    const { host, calls } = await ouvrir(() => answer);

    await pick(host, 1, 'take-offline');
    expect(document.querySelector('[data-admin-motive]')).toBeNull();
    const confirm = confirmer();
    await act(async () => confirm?.click());
    await mounter.settle();

    expect(stateText(host, 1)).toContain('Hors ligne');
    expect(posts(calls)[0]?.path).toBe(`/api/v1/admin/posts/${ID(1)}/gestures`);
    expect(posts(calls)[0]?.body).toEqual({ gesture: 'take-offline' });
    await act(async () => release({ ok: true, data: view(1) }));
    await mounter.settle();
  });

  test('un refus défait l’effet : la ligne redevient « Publiée »', async () => {
    const { host } = await ouvrir(() => ({ ok: false, status: 403, error: 'nope', code: 'FORBIDDEN' }));
    await pick(host, 1, 'take-offline');
    await click(confirmer());
    await mounter.settle();
    expect(stateText(host, 1)).toContain('Publiée');
    expect(document.querySelector('[data-admin-confirm-error]')?.textContent).not.toBe('');
  });

  test('hors du rang souverain, le motif est demandé et part avec le geste', async () => {
    const { host, calls } = await ouvrir(() => ({ ok: true, data: view(2, { state: 'published', visibility: 'FRIENDS', moderationHiddenAt: null, moderationPriorVisibility: null }) }), ADMIN);
    await pick(host, 2, 'restore');
    /* L’ADMIN trouve le motif proposé déjà écrit (#10562) : la confirmation est offerte d’emblée. */
    expect(confirmer()?.disabled).toBe(false);
    mounter.type(document, '[data-admin-motive]', 'Erreur de modération');
    await click(confirmer());
    expect(posts(calls)[0]?.body).toEqual({ gesture: 'restore', reason: 'Erreur de modération' });
    expect(stateText(host, 2)).toContain('Publiée');
  });

  test('changer l’audience : choisir « Amis » sur une hors ligne réservée aux amis, confirmer, la remet en ligne pour ses amis', async () => {
    const { host, calls } = await ouvrir(() => ({ ok: true, data: view(2, { state: 'published', visibility: 'FRIENDS', moderationHiddenAt: null, moderationPriorVisibility: null }) }));
    await pick(host, 2, 'set-visibility', 'FRIENDS');
    await click(confirmer());
    expect(posts(calls)[0]?.body).toEqual({ gesture: 'set-visibility', visibility: 'FRIENDS' });
    expect(stateText(host, 2)).toContain('Publiée');
  });

  test('BIGBOSS : après le choix du niveau, la raison est proposée et facultative ; écrite, elle part (#26974)', async () => {
    const { host, calls } = await ouvrir(() => ({ ok: true, data: view(1, { state: 'published', visibility: 'CLOSE', moderationHiddenAt: null, moderationPriorVisibility: 'PUBLIC' }) }));
    await pick(host, 1, 'set-visibility', 'CLOSE');
    expect(document.querySelector('[data-admin-motive]')?.closest('label')?.textContent).toContain('facultatif');
    expect(confirmer()?.disabled).toBe(false);
    expect(document.querySelector('[data-admin-action="cancel"]')).not.toBeNull();
    mounter.type(document, '[data-admin-motive]', 'Hors sujet');
    await click(confirmer());
    expect(posts(calls)[0]?.body).toEqual({ gesture: 'set-visibility', visibility: 'CLOSE', reason: 'Hors sujet' });
  });

  test('BIGBOSS lit quand l’auteur est prévenu, à la place du compteur tant que le champ est vide (#26974)', async () => {
    const phrase = 'Avec un motif, l’auteur est prévenu. Sans motif, il ne l’est pas.';
    const { host } = await ouvrir(() => ({ ok: true, data: view(1) }));
    await pick(host, 1, 'set-visibility', 'CLOSE');
    const note = () => document.querySelector('[data-admin-motive-count]')?.textContent ?? '';
    expect(note()).toBe(phrase);
    mounter.type(document, '[data-admin-motive]', 'ab');
    expect(note()).toContain('2 sur 3');
    expect(confirmer()?.disabled).toBe(true);
  });

  const CLOSED = () => ({ ok: true, data: view(1, { state: 'published', visibility: 'CLOSE', moderationHiddenAt: null, moderationPriorVisibility: 'PUBLIC' }) }) as const;

  test('ADMIN : changer l’audience propose une raison facultative, jamais préremplie, et dit l’auteur prévenu (#26974)', async () => {
    const { host, calls } = await ouvrir(CLOSED, ADMIN);
    await pick(host, 1, 'set-visibility', 'CLOSE');
    const field = () => document.querySelector<HTMLTextAreaElement>('[data-admin-motive]');
    expect(field()?.value).toBe('');
    expect(field()?.closest('label')?.textContent).toContain('facultatif');
    expect(document.querySelector('[data-admin-motive-count]')?.textContent).toBe('L’auteur sera prévenu, avec ou sans motif.');
    mounter.type(document, '[data-admin-motive]', 'ab');
    expect(confirmer()?.disabled).toBe(true);
    mounter.type(document, '[data-admin-motive]', '');
    await click(confirmer());
    expect(posts(calls)[0]?.body).toEqual({ gesture: 'set-visibility', visibility: 'CLOSE' });
  });

  test('ADMIN : sur une publication hors ligne, la raison est exigée — changer l’audience la remet en ligne (#26974)', async () => {
    const { host, calls } = await ouvrir(CLOSED, ADMIN);
    await pick(host, 2, 'set-visibility', 'CLOSE');
    const field = document.querySelector<HTMLTextAreaElement>('[data-admin-motive]');
    expect(field?.value).toBe('');
    expect(field?.closest('label')?.textContent).not.toContain('facultatif');
    expect(confirmer()?.disabled).toBe(true);
    mounter.type(document, '[data-admin-motive]', 'Hors sujet');
    await click(confirmer());
    expect(posts(calls)[0]?.body).toEqual({ gesture: 'set-visibility', visibility: 'CLOSE', reason: 'Hors sujet' });
  });

  test('BIGBOSS : hors ligne aussi, la raison reste facultative (#26974)', async () => {
    const { host } = await ouvrir(CLOSED);
    await pick(host, 2, 'set-visibility', 'CLOSE');
    expect(confirmer()?.disabled).toBe(false);
  });

  test('un refus REASON_REQUIRED se dit en mots : il faut un motif pour remettre en ligne (#26974)', async () => {
    const { host } = await ouvrir(() => ({ ok: false, status: 400, error: 'refusé', code: 'REASON_REQUIRED' }), ADMIN);
    await pick(host, 1, 'set-visibility', 'CLOSE');
    await click(confirmer());
    await mounter.settle();
    expect(document.querySelector('[data-admin-confirm-error]')?.textContent).toBe('Cette publication est hors ligne : écrivez un motif pour la remettre en ligne.');
  });

  test('ADMIN : la raison écrite part (#26974)', async () => {
    const { host, calls } = await ouvrir(CLOSED, ADMIN);
    await pick(host, 1, 'set-visibility', 'CLOSE');
    mounter.type(document, '[data-admin-motive]', 'Hors sujet');
    await click(confirmer());
    expect(posts(calls)[0]?.body).toEqual({ gesture: 'set-visibility', visibility: 'CLOSE', reason: 'Hors sujet' });
  });

  test('MODERATOR : changer l’audience exige une raison écrite, jamais préremplie (#26974)', async () => {
    const { host, calls } = await ouvrir(CLOSED, adminIdentityFixture({ role: 'MODERATOR' }));
    await pick(host, 1, 'set-visibility', 'CLOSE');
    expect(document.querySelector<HTMLTextAreaElement>('[data-admin-motive]')?.value).toBe('');
    expect(document.querySelector('[data-admin-motive-count]')?.textContent).toContain('0 sur 3');
    expect(confirmer()?.disabled).toBe(true);
    mounter.type(document, '[data-admin-motive]', 'Hors sujet');
    await click(confirmer());
    expect(posts(calls)[0]?.body).toEqual({ gesture: 'set-visibility', visibility: 'CLOSE', reason: 'Hors sujet' });
  });

  test('le menu ne propose que les audiences que la passerelle accepte : jamais plus large que l’auteur, jamais celle déjà servie (#10471)', async () => {
    const { host } = await ouvrir(() => ({ ok: true, data: view(1) }));
    const audiences = (items: readonly HTMLButtonElement[]) => items.map((item) => item.getAttribute('data-admin-post-audience')).filter((value) => value !== null);
    expect(audiences(await menu(host, 1))).toEqual(['ACQUAINTANCES', 'FRIENDS', 'CLOSE', 'BLOOD', 'COMMUNITY', 'PRIVATE']);
    await closeMenu();
    expect(audiences(await menu(host, 2))).toEqual(['FRIENDS', 'CLOSE', 'BLOOD', 'PRIVATE']);
  });

  test('un refus AUDIENCE_WIDENING se dit en mots : l’audience de l’auteur, pas « pas le droit » (#10471)', async () => {
    const { host } = await ouvrir(() => ({ ok: false, status: 403, error: 'refusé', code: 'AUDIENCE_WIDENING' }));
    await pick(host, 1, 'set-visibility', 'FRIENDS');
    await click(confirmer());
    await mounter.settle();
    const error = document.querySelector('[data-admin-confirm-error]')?.textContent ?? '';
    expect(error).toContain('auteur');
    expect(error).not.toContain('pas le droit');
  });

  test('le filtre d’état part à la passerelle', async () => {
    const { host, calls } = await ouvrir(() => ({ ok: true, data: view(1) }));
    await click(host.querySelector('[data-admin-filters-more]'));
    const filter = document.querySelector('[data-admin-filters-sheet] [data-admin-filter="state"]') as HTMLSelectElement;
    expect([...filter.options].map((option) => option.textContent)).toEqual(['Tous', 'Publiée', 'Hors ligne', 'Privée', 'Expirée', 'Retirée']);
    act(() => {
      filter.value = 'offline';
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await mounter.settle();
    const last = calls.filter((call) => call.method === 'GET' && !(call.path.split('?')[0] ?? '').endsWith('/stats')).at(-1);
    expect(new URL(`http://x${last?.path ?? ''}`).searchParams.get('state')).toBe('offline');
  });
});
