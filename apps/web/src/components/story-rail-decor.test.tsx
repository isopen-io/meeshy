import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import { resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';

import { decoratedSpill } from '@/components/avatar-ring';
import { MY_PROFILE_QUERY_KEY } from '@/lib/api/profile';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { PINNED_BAND_HEIGHT, pinnedBandHeight } from '@/lib/lens/pinned-rail';
import { preloadRingDesigns } from '@/lib/profile-decor/author-ring';
import type { StoryTrayGroup } from '@/lib/view/story-tray';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PinnedRailBand } from './pinned-rail-band';
import { RAIL_TILE_COMPACT, RAIL_TILE_GRANDE, railCellWidth, railRingBox } from './rail-tile';
import { StoryRail } from './story-rail';

/**
 * LE RAIL DES STORIES GARDE LEUR PLACE AUX CADRES ET À LEURS BADGES (#20532, iso `StoryEntryMetrics.railReserve`) : rien
 * de rogné par le défilement, rien sur un nom ni sur le voisin, les visages alignés. Sans cadre, le rail d'avant.
 */

const FILET: ServedProfileDecorItem = { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null };
const MASQUE: ServedProfileDecorItem = { pack: 'cadres-illustres', item: 'masque-felin', origin: 'builtin', contract: null };
const MASQUE_REACH = 1.4;

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const sessionBefore = sessionStore.getState().session;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), preloadRingDesigns()]);
});
afterEach(() => {
  mounter.unmountAll();
  appQueryClient.removeQueries({ queryKey: MY_PROFILE_QUERY_KEY });
  sessionStore.setState({ session: sessionBefore });
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const group = (authorId: string, ring: ServedProfileDecorItem | null, moodEmoji?: string): StoryTrayGroup => ({
  authorId,
  author: { id: authorId, displayName: authorId, ...(ring === null ? {} : { profileDecor: { avatarRing: ring } }) } as unknown as StoryTrayGroup['author'],
  stories: [{ id: `st-${authorId}`, isViewedByMe: false } as StoryTrayGroup['stories'][number]],
  latestAt: 0,
  hasUnseen: true,
  isMine: false,
  entryStoryId: `st-${authorId}`,
  ...(moodEmoji === undefined ? {} : { moodEmoji }),
});

const wearMyself = (ring: ServedProfileDecorItem): void => {
  sessionStore.getState().establish({ user: { id: 'u-moi', username: 'moi', displayName: 'Moi' }, token: 'jwt', sessionToken: 'sess', expiresIn: 3_600 });
  appQueryClient.setQueryData(MY_PROFILE_QUERY_KEY, { id: 'u-moi', username: 'moi', profileDecor: { avatarRing: ring, banner: null, bannerFrame: null } });
};

const ME = { viewerId: 'u-moi', hasActiveStory: false, hasAnyStory: false, moodEmoji: undefined, avatar: undefined, displayName: 'Moi' } as const;

const rail = (variant: 'grande' | 'pinned', groups: readonly StoryTrayGroup[], withMe = false) =>
  mounter.mount(<StoryRail variant={variant} groups={groups} loading={false} language="fr" {...(withMe ? { self: ME } : {})} />);

const px = (value: string | undefined): number => (value === undefined || value === '' ? 0 : Number.parseFloat(value));
const styled = (host: ParentNode, selector: string): CSSStyleDeclaration => host.querySelector<HTMLElement>(selector)!.style;

/** La place d'une tuile, lue dans ce qui est rendu : marges de la cellule, écart sous l'anneau, air du rail. */
const tileOf = (host: ParentNode, authorId: string) => {
  const cell = host.querySelector(`[data-story-author="${authorId}"]`)!.closest('li')!;
  return { side: [px(cell.style.marginInlineStart), px(cell.style.marginInlineEnd)], width: px(cell.style.width), below: px(styled(cell, '[data-anneau]').marginBottom) };
};
const GAP = 8;
const LABEL_GAP = 4;

describe('le grand rail', () => {
  test('sans cadre, aucune réserve : le rail d’avant, au pixel', async () => {
    const host = await rail('grande', [group('a', null, '🎉'), group('b', null)], true);
    const list = styled(host, 'ul');
    expect([px(list.paddingBlockStart || list.paddingBlock), px(list.paddingBlockEnd || list.paddingBlock)]).toEqual([8, 8]);
    for (const id of ['a', 'b']) expect(tileOf(host, id)).toEqual({ side: [0, 0], width: 96, below: 0 });
    for (const marker of ['[data-mood]', '[data-self-create]', '[data-self-mood]']) {
      const style = styled(host, marker);
      expect([style.right, style.bottom, style.top, style.insetInlineEnd, style.insetInlineStart].filter((value) => value !== '' && value !== undefined)).toEqual([]);
    }
  });

  test('dès qu’un cadre s’y montre : le haut et le bas pour TOUTES les tuiles, les côtés pour la sienne', async () => {
    const host = await rail('grande', [group('a', FILET), group('b', null), group('c', FILET)], true);
    const spill = decoratedSpill(RAIL_TILE_GRANDE, RAIL_TILE_GRANDE / 2);
    const halo = (railRingBox(RAIL_TILE_GRANDE) - RAIL_TILE_GRANDE) / 2;
    expect(px(styled(host, 'ul').paddingBlockStart) + halo).toBeGreaterThanOrEqual(spill);
    const [a, b, c] = ['a', 'b', 'c'].map((id) => tileOf(host, id));
    expect(halo + (a?.below ?? 0) + LABEL_GAP).toBeGreaterThanOrEqual(spill);
    expect([b?.below, c?.below]).toEqual([a?.below, a?.below]);
    expect(px(styled(host, '[data-story-self] [data-anneau-box]').marginBottom)).toBe(a?.below ?? NaN);
    expect(b?.side).toEqual([0, 0]);
    expect(a?.side[0]).toBe(a?.side[1] ?? NaN);
    /* Deux cadres côte à côte, puis un cadre et un anneau nu : leurs badges ne se croisent pas. */
    const air = (railCellWidth(RAIL_TILE_GRANDE, true) - RAIL_TILE_GRANDE) / 2;
    const side = a?.side[0] ?? 0;
    expect(2 * (air + side) + GAP).toBeGreaterThanOrEqual(2 * spill);
    const bareReach = halo + resolveAvatarAdornments({ nominal: RAIL_TILE_GRANDE }).rim;
    expect(2 * air + side + GAP).toBeGreaterThanOrEqual(spill + bareReach);
  });

  test('l’humeur peinte sur l’anneau d’un pair décoré sort de son cadre', async () => {
    const host = await rail('grande', [group('a', FILET, '🎉')]);
    const mood = styled(host, '[data-mood]');
    const size = RAIL_TILE_GRANDE;
    const side = px(mood.width);
    const center = railRingBox(size) / 2 - px(mood.right) - side / 2;
    expect(px(mood.right)).toBe(px(mood.bottom));
    expect(Math.SQRT2 * center - side / 2).toBeGreaterThanOrEqual(size / 2);
  });

  test('ma tuile : le « + » et l’humeur sortent de mon cadre illustré, et le rail leur fait la place', async () => {
    wearMyself(MASQUE);
    const host = await rail('grande', [group('b', null)], true);
    expect(host.querySelector('[data-story-self] [data-ring-decor="front"]')).not.toBeNull();
    const size = RAIL_TILE_GRANDE;
    const painted = (size * MASQUE_REACH) / 2;
    const spill = decoratedSpill(size, painted);
    const disc = px(styled(host, '[data-self-create-disc]').width);
    const plus = styled(host, '[data-self-create]');
    const mood = styled(host, '[data-self-mood]');
    const centers = [plus.top, plus.insetInlineStart, mood.bottom, mood.insetInlineEnd].map((inset) => railRingBox(size) / 2 - px(inset) - disc / 2);
    expect(new Set(centers).size).toBe(1);
    expect(Math.SQRT2 * (centers[0] ?? 0) - disc / 2).toBeGreaterThanOrEqual(painted);
    const halo = (railRingBox(size) - size) / 2;
    expect(px(styled(host, 'ul').paddingBlockStart) + halo).toBeGreaterThanOrEqual(spill);
    expect(tileOf(host, 'b').below + halo + LABEL_GAP).toBeGreaterThanOrEqual(spill);
    const cell = host.querySelector<HTMLElement>('li[data-story-self]')!;
    expect(px(cell.style.marginInlineStart)).toBeGreaterThan(0);
    expect(cell.style.marginInlineEnd).toBe(cell.style.marginInlineStart);
  });
});

describe('la bande épinglée', () => {
  test('48 tant qu’aucun cadre ne s’y montre ; plus haute dès qu’un anneau décoré y paraît, et ses badges y tiennent', async () => {
    expect(pinnedBandHeight(false)).toBe(PINNED_BAND_HEIGHT);
    const spill = decoratedSpill(RAIL_TILE_COMPACT, RAIL_TILE_COMPACT / 2);
    expect(pinnedBandHeight(true)).toBe(RAIL_TILE_COMPACT + 2 * spill);
    const band = async (groups: readonly StoryTrayGroup[]) => {
      const host = await mounter.mount(<PinnedRailBand pinned railProps={{ groups, loading: false, language: 'fr' }} />);
      return host.querySelector<HTMLElement>('[data-pinned-band]')?.style.height;
    };
    expect(await band([group('a', null), group('b', null)])).toBe(`${PINNED_BAND_HEIGHT}px`);
    expect(await band([group('a', null), group('b', FILET)])).toBe(`${pinnedBandHeight(true)}px`);
  });

  test('deux anneaux décorés voisins ne se touchent pas ; un anneau nu garde sa case', async () => {
    const host = await rail('pinned', [group('a', FILET), group('b', FILET), group('c', null)]);
    const spill = decoratedSpill(RAIL_TILE_COMPACT, RAIL_TILE_COMPACT / 2);
    const air = (railCellWidth(RAIL_TILE_COMPACT, false) - RAIL_TILE_COMPACT) / 2;
    expect(2 * (air + (tileOf(host, 'a').side[1] ?? 0)) + GAP).toBeGreaterThanOrEqual(2 * spill);
    expect(tileOf(host, 'c').side).toEqual([0, 0]);
  });
});
