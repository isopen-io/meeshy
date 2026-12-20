/**
 * Mode fantôme (#25120) — « ne plus être listé dans les vues des stories, sauf
 * si on y réagit » (directive porteur 2026-12-20), sur la liste « Vu par »
 * (`namedViewsScope`, partagée par `GET /posts/:id/views` et
 * `GET /posts/:id/interactions`).
 *
 * Le monde évalue la loi des cercles ; la loi de trace et le cache des
 * préférences sont ceux de la production.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { namedViewsScope } from '../../../../services/posts/namedViewers';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';
import { ADULT_BIRTH, messagingWorld, table } from '../../../helpers/messaging-circle-world';

const AUTEUR = '6900000000000000000000a1';
const FANTOME = '6900000000000000000000a2';
const AMIE = '6900000000000000000000a3';
const REAGIT = '6900000000000000000000a4';
const REPOND = '6900000000000000000000a5';
const STORY = '6900000000000000000000f1';

type Privacy = Record<string, boolean>;
type Interactions = { reactions?: string[]; comments?: string[]; responses?: string[]; replies?: string[]; fail?: boolean };

const inList = (where: Record<string, unknown>, key: string): string[] =>
  ((where[key] as { in?: string[] } | undefined)?.in ?? []);

function monde(privacy: Record<string, Privacy>, interactions: Interactions = {}) {
  const viewers = [FANTOME, AMIE, REAGIT, REPOND];
  const world = messagingWorld({
    links: viewers.map((id) => [AUTEUR, id, 'FRIEND'] as [string, string, 'FRIEND']),
    users: [AUTEUR, ...viewers].map((id) => ({ id, birthDate: ADULT_BIRTH, blockedUserIds: [] })),
    communityMembers: [],
  });
  const postView = table(viewers.map((userId, i) => ({ id: `v${i}`, postId: STORY, userId, viewedAt: new Date(2026, 11, 1, i) })));
  const among = (ids: string[] | undefined, key: 'userId' | 'authorId') => async ({ where }: { where: Record<string, unknown> }) => {
    if (interactions.fail) throw new Error('mongo down');
    return (ids ?? []).filter((id) => inList(where, key).includes(id)).map((id) => ({ [key]: id }));
  };
  return {
    ...world.prisma,
    postView,
    postReaction: { findMany: among(interactions.reactions, 'userId') },
    postComment: { findMany: among(interactions.comments, 'authorId') },
    postInteractiveResponse: { findMany: among(interactions.responses, 'userId') },
    message: {
      findMany: async ({ where }: { where: { storyReplyToId: string; sender: { userId: { in: string[] } } } }) => {
        if (interactions.fail) throw new Error('mongo down');
        return (interactions.replies ?? [])
          .filter((id) => where.storyReplyToId === STORY && where.sender.userId.in.includes(id))
          .map((id) => ({ senderId: `p-${id}` }));
      },
    },
    participant: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((id) => ({ userId: id.replace(/^p-/, '') })),
    },
    userPreferences: {
      findMany: async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.filter((id) => privacy[id]).map((id) => ({ userId: id, privacy: privacy[id] })),
    },
    userPreference: { findMany: async () => [] },
  } as unknown as PrismaClient;
}

const named = async (prisma: PrismaClient, type: string) =>
  [...(await namedViewsScope(prisma as never, { authorId: AUTEUR, type }, { postId: STORY })).where.userId.in].sort();

const SILENCE = { showStoryViews: false };

describe('namedViewsScope — le mode fantôme sur les vues de story (#25120)', () => {
  beforeEach(() => clearPrivacyPreferencesCache());

  it('par défaut, chacun reste nommé (rétrocompatible)', async () => {
    expect(await named(monde({}), 'STORY')).toEqual([FANTOME, AMIE, REAGIT, REPOND].sort());
  });

  it('un viewer qui tait ses vues de story n’est plus nommé — et il est compté', async () => {
    const scope = await namedViewsScope(monde({ [FANTOME]: SILENCE }) as never, { authorId: AUTEUR, type: 'STORY' }, { postId: STORY });
    expect([...scope.where.userId.in].sort()).toEqual([AMIE, REAGIT, REPOND].sort());
    expect(scope.publicViewCount).toBe(1);
  });

  it.each([
    ['une réaction', { reactions: [REAGIT] }],
    ['un commentaire', { comments: [REAGIT] }],
    ['une réponse interactive', { responses: [REAGIT] }],
    ['une réponse en message', { replies: [REAGIT] }],
  ])('%s lève le silence de celui qui l’a faite, et de lui seul', async (_label, interactions) => {
    const prisma = monde({ [FANTOME]: SILENCE, [REAGIT]: SILENCE }, interactions);
    expect(await named(prisma, 'STORY')).toEqual([AMIE, REAGIT, REPOND].sort());
  });

  it('RÉCIPROCITÉ : un auteur qui tait ses vues ne voit nommés que ceux qui ont interagi', async () => {
    const prisma = monde({ [AUTEUR]: SILENCE }, { reactions: [REAGIT], replies: [REPOND] });
    expect(await named(prisma, 'STORY')).toEqual([REAGIT, REPOND].sort());
  });

  it('interactions ILLISIBLES ⇒ le silence tient (fermé)', async () => {
    const prisma = monde({ [REAGIT]: SILENCE }, { reactions: [REAGIT], fail: true });
    expect(await named(prisma, 'STORY')).toEqual([FANTOME, AMIE, REPOND].sort());
  });

  it('hors story, la clé ne s’applique pas encore (posts et réels : décision #25128)', async () => {
    expect(await named(monde({ [FANTOME]: SILENCE }), 'POST')).toEqual([FANTOME, AMIE, REAGIT, REPOND].sort());
  });
});
