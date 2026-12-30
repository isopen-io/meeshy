import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

import type { PersonSummary } from '@/lib/api/friend-requests';
import type { HttpTransport } from '@/lib/api/http';
import type { Conversation } from '@/lib/api/types';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { AuthorRingsContext } from '@/lib/profile-decor/author-ring';
import { decoratedSpill } from '@/components/avatar-ring';
import { CommunityNewMembers } from '@/routes/community-new-members';
import { StoryCubeFace } from '@/routes/story-cube-face';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ActiveMembersStack } from './active-members-stack';
import { ConversationDetailsAvatar } from './conversation-details-avatar';
import { UnifiedMapPersonCard } from './unified-map-person-card';

/**
 * LES HÔTES SERRÉS GARDENT LA PLACE DES BADGES D'UN AVATAR DÉCORÉ (#20532) : posés hors du cadre, ils mordaient sur le
 * nom écrit dessous, sortaient d'une carte qui rogne, ou couvraient le visage voisin. Sans cadre, aucun style n'est ajouté.
 */

const FILET: ServedProfileDecorItem = { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null };
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadCirclesCatalog('fr'), loadCommunityMembershipCatalog('fr')]);
});
afterEach(() => mounter.unmountAll());
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const px = (value: string | undefined): number => (value === undefined || value === '' ? 0 : Number.parseFloat(value));
/** La marge que l'hôte ajoute autour de l'avatar, où qu'il la pose entre lui et `host`. */
const room = (host: Element, side: 'marginBottom' | 'marginInlineStart' | 'paddingInlineStart'): number => {
  const avatar = host.querySelector('.avatar-root')!;
  const boxes: HTMLElement[] = [];
  for (let node = avatar.parentElement; node !== null && node !== host.parentElement; node = node.parentElement) boxes.push(node);
  return Math.max(...boxes.map((node) => px(node.style[side])));
};

describe('un nom écrit sous l’avatar', () => {
  const GAP_DETAILS = 8;
  /** L'écart que la face du cube pose entre l'avatar et le nom, en px (`gap-n` = n × 4). */
  const gapOf = (host: Element): number => 4 * Number(host.querySelector('[data-story-cube-face] .flex-col')?.className.match(/\bgap-(\d+)\b/)?.[1]);

  const details = (ring?: ServedProfileDecorItem) =>
    mounter.mount(
      <ConversationDetailsAvatar
        conversation={
          {
            id: 'c1',
            type: 'direct',
            title: 'Nour',
            participants: [
              { id: 'p-nour', userId: 'u-nour', type: 'user', displayName: 'Nour', ...(ring === undefined ? {} : { profileDecor: { avatarRing: ring, banner: null } }) },
              { id: 'p-moi', userId: 'u-moi', type: 'user', displayName: 'Moi' },
            ],
          } as unknown as Conversation
        }
        viewerId="u-moi"
        title="Nour"
        accent="#6366F1"
      />,
    );

  test('les détails d’une conversation', async () => {
    expect(room(await details(), 'marginBottom')).toBe(0);
    expect(room(await details(FILET), 'marginBottom') + GAP_DETAILS).toBeGreaterThanOrEqual(decoratedSpill(88, 44));
  });

  const face = (ring: ServedProfileDecorItem | null) =>
    mounter.mount(
      <StoryCubeFace
        side="right"
        faceRef={() => undefined}
        neighbour={{ storyId: 's', name: 'Nour', initials: 'N', presenceKey: 'u-nour', ringRef: ring, avatarSrc: undefined, thumbnail: '', background: '#000' } as unknown as Parameters<typeof StoryCubeFace>[0]['neighbour']}
      />,
    );

  test('la face voisine du cube des stories', async () => {
    expect(gapOf(await face(null))).toBe(12);
    expect(gapOf(await face(FILET))).toBeGreaterThanOrEqual(decoratedSpill(72, 36));
  });
});

describe('une carte qui rogne à 12 px de l’avatar', () => {
  const PADDING = 12;

  const card = (ringRef: ServedProfileDecorItem | null) =>
    mounter.mount(
      <UnifiedMapPersonCard
        language="fr"
        now={Date.parse('2026-12-07T10:00:00Z')}
        talking={false}
        model={{
          id: 'leo',
          name: 'Léo',
          avatar: undefined,
          presence: undefined,
          circle: 'CLOSE',
          precision: 'exact',
          updatedAt: '2026-12-07T09:58:00Z',
          expiresAt: '2026-12-07T10:42:00Z',
          motion: undefined,
          distance: { kind: 'unknown' },
          directions: '',
          actions: [],
          overflow: [],
          battery: undefined,
          listening: undefined,
          ringRef,
        }}
        handlers={{ onCall: () => undefined, onWrite: () => undefined, talkie: { press: () => undefined, release: () => undefined }, onBring: () => undefined, onOverflow: () => undefined, onAuthorizeLocation: () => undefined, onStep: () => undefined }}
      />,
    );

  test('la fiche d’une personne sur la carte', async () => {
    expect(room(await card(null), 'marginInlineStart')).toBe(0);
    expect(room(await card(FILET), 'marginInlineStart') + PADDING).toBeGreaterThanOrEqual(decoratedSpill(40, 20));
  });

  const person = (id: string, ring: ServedProfileDecorItem | null): PersonSummary => ({ id, username: id, displayName: id, avatar: null, ...(ring === null ? {} : { ring }) }) as unknown as PersonSummary;

  const candidates = async (people: readonly PersonSummary[]) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    queryClient.setQueryData(['users', 'search', 'zoe'], people);
    const host = await mounter.mount(
      <CommunityNewMembers deps={{ source: 'fixtures', transport: {} as HttpTransport, queryClient, isOnline: () => true }} language="fr" chosen={new Map()} onToggle={() => undefined} />,
    );
    typeInto(host.querySelector<HTMLInputElement>('[data-community-new-members-search]'), 'zoe');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    return [...host.querySelectorAll<HTMLElement>('[data-community-new-members-candidate]')];
  };

  test('les personnes à inviter : la réserve est la même pour toute la liste, les visages restent alignés', async () => {
    const bare = await candidates([person('zoe-a', null), person('zoe-b', null)]);
    expect(bare.map((row) => row.style.paddingInlineStart)).toEqual(['', '']);
    const mixed = await candidates([person('zoe-a', null), person('zoe-b', FILET)]);
    expect(mixed).toHaveLength(2);
    expect(mixed[0]?.style.paddingInlineStart).toBe(mixed[1]?.style.paddingInlineStart ?? '');
    expect(px(mixed[1]?.style.paddingInlineStart)).toBeGreaterThanOrEqual(decoratedSpill(40, 20));
  });
});

describe('une pile de visages qui se chevauchent', () => {
  const member = (id: string) => ({ id, name: id, username: id, avatar: undefined, count: 1 });
  const stack = async (rings: ReadonlyMap<string, ServedProfileDecorItem>) => {
    const host = await mounter.mount(
      <AuthorRingsContext.Provider value={rings}>
        <ActiveMembersStack members={['u-a', 'u-b', 'u-c'].map(member)} accent="#6366F1" />
      </AuthorRingsContext.Provider>,
    );
    return [...host.querySelectorAll<HTMLElement>('[data-active-member]')].map((cell) => px(cell.style.marginInlineStart));
  };

  test('les membres actifs : un visage décoré ne se laisse recouvrir par aucun voisin, les autres gardent leur pile', async () => {
    expect(await stack(new Map())).toEqual([0, -8, -8]);
    expect(await stack(new Map([['u-a', FILET]]))).toEqual([0, 0, -8]);
    expect(await stack(new Map([['u-c', FILET]]))).toEqual([0, -8, 0]);
  });
});
