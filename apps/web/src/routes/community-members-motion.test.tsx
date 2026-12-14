import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import type { ApiResult } from '@/lib/api/http';
import { communityJoinRequestsQueryKey } from '@/lib/api/community-join-requests';
import { communityMembersQueryKey, type CommunityMember } from '@/lib/api/community-members';
import { appQueryClient } from '@/lib/api/query-client';
import { EXIT_ATTRIBUTE } from '@/lib/view/exit-presence';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { REORDER_FLIP_DURATION_MS } from '@/lib/view/list-reorder-flip';
import { communityFixture, setupCommunityScreenTests, tick, VIEWER_ID } from '@/test-support/community-screen-harness';
import type { RoutedReply } from '@/test-support/routed-transport';

/**
 * **L'ÉCRAN MEMBRES BOUGE AU LIEU DE SAUTER** (#18318, M1 « Membres : panneau
 * et lignes ») — le panneau des gestes d'un membre entre et sort en fondu au
 * lieu de paraître et de disparaître d'un coup, et la ligne d'un membre retiré
 * se replie avant de quitter la liste. Un membre qui change de rôle change de
 * section sans laisser de fantôme derrière lui. Sous « Réduire les
 * animations », rien ne se met en scène.
 */

const { mounter, mountAt, waitFor } = setupCommunityScreenTests();

const member = (over: Partial<CommunityMember>): CommunityMember => ({
  id: 'row-owner',
  userId: VIEWER_ID,
  role: 'admin',
  name: 'Owner',
  username: 'owner',
  avatar: null,
  online: false,
  ...over,
});

const bob = member({ id: 'row-bob', userId: 'u-bob', role: 'member', name: 'Bob', username: 'bob' });
const awa = member({ id: 'row-awa', userId: 'u-awa', role: 'member', name: 'Awa', username: 'awa' });

const writes: RoutedReply = (req) => (req.method === 'DELETE' || req.method === 'PATCH' ? ({ ok: true, data: null } as ApiResult<unknown>) : undefined);
const held: RoutedReply = (req) => (req.method === 'GET' && req.path.endsWith('/members') ? (new Promise(() => undefined) as unknown as ApiResult<unknown>) : undefined);

const open = (members: readonly CommunityMember[] = [member({}), bob, awa]) =>
  mountAt({
    url: '/communities/m-club/members',
    community: communityFixture(),
    ready: '[data-community-members-back]',
    replies: [held, writes],
    seed: () => {
      appQueryClient.setQueryData(communityMembersQueryKey('m-club'), { pages: [{ members, nextOffset: null }], pageParams: [0] });
      appQueryClient.setQueryData(communityJoinRequestsQueryKey('m-club'), { pages: [{ requests: [], nextCursor: null }], pageParams: [null] });
    },
  });

const rowOf = (host: ParentNode, userId: string) => host.querySelector<HTMLElement>(`[data-community-member="${userId}"]`);
const manage = (host: ParentNode, userId: string) => rowOf(host, userId)?.querySelector<HTMLElement>('[data-community-member-manage]') ?? null;
const panelOf = (host: ParentNode, userId: string) => rowOf(host, userId)?.querySelector<HTMLElement>('[data-community-member-gestures]') ?? null;

let originalMatchMedia: typeof window.matchMedia;
const reduceMotion = (on: boolean) => {
  window.matchMedia = ((query: string) => {
    const served = originalMatchMedia.call(window, query);
    const matches = query.includes('reduce') ? on : served.matches;
    return { matches, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false };
  }) as typeof window.matchMedia;
};

/**
 * L'ANIMATION EST TENUE PAR LE TÉMOIN : sa fin ne vient que du repli minuté
 * d'`useExitMotion`. Sans elle, un moteur sans `animate` (ou dont une suite
 * voisine a retiré l'espion) fait partir la ligne au même tour que le clic, et
 * la sortie ne s'observe plus — mesuré sur la suite complète de la CI.
 */
let ownAnimate: PropertyDescriptor | undefined;

beforeEach(() => {
  originalMatchMedia = window.matchMedia;
  reduceMotion(false);
  const proto = HTMLElement.prototype;
  ownAnimate = Object.getOwnPropertyDescriptor(proto, 'animate');
  proto.animate = (() => ({ finished: new Promise(() => undefined), cancel: () => undefined }) as unknown as Animation) as typeof proto.animate;
});

afterEach(() => {
  window.matchMedia = originalMatchMedia;
  const proto = HTMLElement.prototype;
  if (ownAnimate === undefined) Reflect.deleteProperty(proto, 'animate');
  else Object.defineProperty(proto, 'animate', ownAnimate);
});

describe('le panneau des gestes d’un membre', () => {
  test('il entre en mouvement, et refermé il reste monté, inerte, le temps de son fondu', async () => {
    const { host } = await open();
    await mounter.click(manage(host, 'u-bob'));
    const panel = panelOf(host, 'u-bob');
    expect(panel?.hasAttribute('data-layer-motion')).toBe(true);
    expect(panel?.hasAttribute('data-leaving')).toBe(false);

    await mounter.click(manage(host, 'u-bob'));
    const leaving = panelOf(host, 'u-bob');
    expect(leaving?.hasAttribute('data-leaving')).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);
    expect(manage(host, 'u-bob')?.getAttribute('aria-expanded')).toBe('false');

    await tick(LAYER_MOTION_MS + 50);
    expect(panelOf(host, 'u-bob')).toBeNull();
  });

  test('sous « Réduire les animations », il part tout de suite', async () => {
    reduceMotion(true);
    const { host } = await open();
    await mounter.click(manage(host, 'u-bob'));
    await mounter.click(manage(host, 'u-bob'));
    expect(panelOf(host, 'u-bob')).toBeNull();
  });
});

describe('la ligne d’un membre', () => {
  test('retirée, elle se replie à sa place, inerte, puis quitte la liste', async () => {
    const { host } = await open();
    await mounter.click(manage(host, 'u-bob'));
    await mounter.click(panelOf(host, 'u-bob')?.querySelector<HTMLElement>('[data-community-member-remove]') ?? null);
    await mounter.click(document.querySelector<HTMLElement>('[data-confirm-dialog="community-member-remove"] [data-confirm="confirm"]'));

    const leaving = await waitFor(host, `[data-community-member="u-bob"][${EXIT_ATTRIBUTE}]`);
    expect(leaving?.hasAttribute(EXIT_ATTRIBUTE)).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);
    expect(rowOf(host, 'u-awa')?.hasAttribute(EXIT_ATTRIBUTE)).toBe(false);

    await tick(REORDER_FLIP_DURATION_MS * 2 + 50);
    expect(rowOf(host, 'u-bob')).toBeNull();
  });

  test('changée de rôle, elle passe dans sa nouvelle section sans laisser de fantôme', async () => {
    const { host } = await open();
    await mounter.click(manage(host, 'u-bob'));
    await mounter.click(panelOf(host, 'u-bob')?.querySelector<HTMLElement>('[data-community-member-make="moderator"]') ?? null);

    const rows = host.querySelectorAll('[data-community-member="u-bob"]');
    expect(rows.length).toBe(1);
    expect(rows[0]?.hasAttribute(EXIT_ATTRIBUTE)).toBe(false);
    expect(rows[0]?.closest('[data-community-member-section]')?.getAttribute('data-community-member-section')).toBe('moderator');
  });

  test('sous « Réduire les animations », la ligne retirée part tout de suite', async () => {
    reduceMotion(true);
    const { host } = await open();
    await mounter.click(manage(host, 'u-bob'));
    await mounter.click(panelOf(host, 'u-bob')?.querySelector<HTMLElement>('[data-community-member-remove]') ?? null);
    await mounter.click(document.querySelector<HTMLElement>('[data-confirm-dialog="community-member-remove"] [data-confirm="confirm"]'));
    expect(rowOf(host, 'u-bob')).toBeNull();
  });

  test('la dernière ligne de sa section retirée, la section se replie avec elle', async () => {
    const { host } = await open([member({}), bob]);
    await mounter.click(manage(host, 'u-bob'));
    await mounter.click(panelOf(host, 'u-bob')?.querySelector<HTMLElement>('[data-community-member-remove]') ?? null);
    await mounter.click(document.querySelector<HTMLElement>('[data-confirm-dialog="community-member-remove"] [data-confirm="confirm"]'));

    const section = await waitFor(host, `[data-community-member-section-host="member"][${EXIT_ATTRIBUTE}]`);
    expect(section?.hasAttribute(EXIT_ATTRIBUTE)).toBe(true);
    await tick(REORDER_FLIP_DURATION_MS * 2 + 50);
    expect(host.querySelector('[data-community-member-section-host="member"]')).toBeNull();
  });

  test('le seul membre d’une section changé de rôle : la section part sans fantôme, il n’est montré qu’une fois', async () => {
    const { host } = await open([member({}), bob]);
    await mounter.click(manage(host, 'u-bob'));
    await mounter.click(panelOf(host, 'u-bob')?.querySelector<HTMLElement>('[data-community-member-make="moderator"]') ?? null);

    expect(host.querySelectorAll('[data-community-member="u-bob"]').length).toBe(1);
    expect(host.querySelector('[data-community-member-section-host="member"]')).toBeNull();
  });
});
