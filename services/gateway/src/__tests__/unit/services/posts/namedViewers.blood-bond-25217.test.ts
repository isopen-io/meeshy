/**
 * « La configuration fantôme ne s'applique pas au Sang » (#25217) — la liste
 * « Vu par » d'une story (`namedViewsScope`), dans les deux sens :
 *
 * - un VIEWER fantôme reste nommé pour l'auteur de son Sang ;
 * - un AUTEUR fantôme voit nommés ses Sangs, en plus de ceux qui ont interagi.
 *
 * Le monde évalue la loi des cercles et celle des niveaux ; la loi de trace et
 * le cache des préférences sont ceux de la production.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { namedViewsScope } from '../../../../services/posts/namedViewers';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';
import { ADULT_BIRTH, MINOR_BIRTH, messagingWorld, table } from '../../../helpers/messaging-circle-world';

const AUTEUR = '6900000000000000000000b1';
const SANG = '6900000000000000000000b2';
const AMIE = '6900000000000000000000b3';
const STORY = '6900000000000000000000f2';

type Privacy = Record<string, boolean>;

function monde(privacy: Record<string, Privacy>, options: { readonly sangIsMinor?: boolean } = {}) {
  const viewers = [SANG, AMIE];
  const world = messagingWorld({
    links: [
      [AUTEUR, SANG, 'BLOOD'],
      [AUTEUR, AMIE, 'FRIEND'],
    ],
    users: [AUTEUR, ...viewers].map((id) => ({
      id,
      birthDate: id === SANG && options.sangIsMinor ? MINOR_BIRTH : ADULT_BIRTH,
      blockedUserIds: [],
    })),
    communityMembers: [],
  });
  const none = async () => [];
  return {
    ...world.prisma,
    postView: table(viewers.map((userId, i) => ({ id: `v${i}`, postId: STORY, userId, viewedAt: new Date(2026, 11, 1, i) }))),
    postReaction: { findMany: none },
    postComment: { findMany: none },
    postInteractiveResponse: { findMany: none },
    message: { findMany: none },
    participant: { findMany: none },
    userPreferences: {
      findMany: async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.filter((id) => privacy[id]).map((id) => ({ userId: id, privacy: privacy[id] })),
    },
    userPreference: { findMany: none },
  } as unknown as PrismaClient;
}

const named = async (prisma: PrismaClient) =>
  [...(await namedViewsScope(prisma as never, { authorId: AUTEUR, type: 'STORY' }, { postId: STORY })).where.userId.in].sort();

const SILENCE = { showStoryViews: false };

describe('namedViewsScope — le Sang n’est pas un fantôme (#25217)', () => {
  beforeEach(() => clearPrivacyPreferencesCache());

  it('un viewer fantôme reste nommé pour l’auteur de son Sang ; un autre fantôme, non', async () => {
    expect(await named(monde({ [SANG]: SILENCE, [AMIE]: SILENCE }))).toEqual([SANG]);
  });

  it('un viewer mineur du Sang qui tait ses vues reste nommé pour son auteur (#25223)', async () => {
    expect(await named(monde({ [SANG]: SILENCE }, { sangIsMinor: true }))).toEqual([AMIE, SANG].sort());
  });

  it('un auteur fantôme voit nommé son Sang mineur (#25223)', async () => {
    expect(await named(monde({ [AUTEUR]: SILENCE }, { sangIsMinor: true }))).toEqual([SANG]);
  });

  it('un auteur fantôme voit nommé son Sang, pas les autres viewers', async () => {
    expect(await named(monde({ [AUTEUR]: SILENCE }))).toEqual([SANG]);
  });
});
