import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

import { decoratedSpill, ringBoxSize, ringDecorSpill } from '@/components/avatar-ring';
import { preloadRingDesigns } from '@/lib/profile-decor/author-ring';
import { resolveRing } from '@/lib/profile-decor/resolve';
import { registerMoodPeekHost } from '@/lib/view/mood-peek';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileHero as OwnHero } from './profile-sections';
import { ProfileHero as PublicHero } from './user-profile-header';

/**
 * LES DEUX FICHES DE PROFIL, SOUS UN CADRE (#20532, iso `avatarSpill` iOS) : la cible de l'humeur suit la pastille que
 * le cadre écarte, et le nom commence sous le dernier badge. Sans cadre, la fiche d'avant, au pixel.
 */

const SIZE = 90;
const EDGE = 4;
const LAURIER: ServedProfileDecorItem = { pack: 'contours-essentiels', item: 'laurier', origin: 'builtin', contract: null };
const MASQUE: ServedProfileDecorItem = { pack: 'cadres-illustres', item: 'masque-felin', origin: 'builtin', contract: null };

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;
let release: (() => void) | undefined;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await preloadRingDesigns();
  release = registerMoodPeekHost();
});
afterEach(() => mounter.unmountAll());
afterAll(async () => {
  await act(async () => {});
  release?.();
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const designOf = (item: ServedProfileDecorItem | null): AvatarRingDesign | null => resolveRing(item, new Map());

const HEROES = {
  'ma fiche': (item: ServedProfileDecorItem | null) =>
    mounter.mount(
      <OwnHero
        language="fr"
        profile={{ username: 'ada', displayName: 'Ada', avatar: null, banner: null }}
        editing={false}
        pending={{}}
        onPick={noop}
        onCancelUpload={noop}
        mood="🎉"
        moodAuthorId="u1"
        decor={{ ring: designOf(item), banner: null }}
      />,
    ),
  'la fiche d’un autre': (item: ServedProfileDecorItem | null) =>
    mounter.mount(
      <PublicHero
        profile={{ id: 'u2', username: 'grace', displayName: 'Grace', avatar: null, banner: null, bio: null, createdAt: null, ...(item === null ? {} : { decor: { avatarRing: item, banner: null } }) }}
        name="Grace"
        accent="#4F46E5"
        presence={null}
        mood="🎉"
      />,
    ),
} as const;

const px = (value: string | undefined): number => (value === undefined || value === '' ? 0 : Number.parseFloat(value));

/** La boîte qui porte la photo et la cible : son bord extérieur sert d'origine aux deux. */
const frameOf = (host: ParentNode): HTMLElement => {
  const box = host.querySelector<HTMLElement>('[data-mood-peek]')?.parentElement;
  if (box === null || box === undefined) throw new Error('aucune cible d’humeur');
  return box;
};

const targetCenter = (host: ParentNode): number => {
  const { style } = host.querySelector<HTMLElement>('[data-mood-peek]')!;
  return px(style.right) + px(style.width) / 2;
};

/** Le centre de la pastille PEINTE, compté depuis le même bord : liseré, anneau, puis la place que la loi lui donne. */
const badgeCenter = (host: ParentNode, ringExtra: number): number => {
  const { style } = host.querySelector<HTMLElement>('[data-mood]')!;
  return EDGE + ringExtra + px(style.right) + px(style.width) / 2;
};

for (const [hero, mount] of Object.entries(HEROES)) {
  describe(hero, () => {
    test('sans cadre : la cible sur sa pastille, et aucune réserve sous la photo', async () => {
      const host = await mount(null);
      expect(targetCenter(host)).toBeCloseTo(badgeCenter(host, 0), 0);
      expect(px(frameOf(host).style.marginBottom)).toBe(0);
    });

    for (const [name, item] of [['contour simple', LAURIER], ['cadre illustré', MASQUE]] as const) {
      test(`${name} : la cible suit la pastille écartée, et le nom reste sous le dernier badge`, async () => {
        const host = await mount(item);
        const ring = designOf(item);
        const box = ringBoxSize(SIZE);
        const extra = (box - SIZE) / 2;
        const film = ringDecorSpill(ring, box);
        const spill = decoratedSpill(SIZE, box / 2 + film);
        expect(targetCenter(host)).toBeCloseTo(badgeCenter(host, extra), 0);
        const { marginBottom } = frameOf(host).style;
        expect(EDGE + extra + px(marginBottom)).toBeGreaterThanOrEqual(spill);
        expect(px(marginBottom)).toBeGreaterThanOrEqual(film);
      });
    }
  });
}
