/**
 * #26885 — QUI VOIT UNE STORY PEUT Y RÉAGIR, avec l'emoji de son choix
 * (décision du porteur, 2026-12-30). Toute autre publication garde la règle des
 * amis acceptés, et commenter n'est pas concerné.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { PostVisibility } from '@meeshy/shared/prisma/client';
import { resolveInteractionTarget, resolveReactionTarget } from '../postVisibility';
import { usableAccountsFindMany } from '../../../__tests__/helpers/usable-accounts';
import { noBlockUserDelegate } from '../../../__tests__/helpers/separation-double';

const AUTHOR = '507f1f77bcf86cd799439044';
const VIEWER = '507f1f77bcf86cd799439011';
const STORY = '507f1f77bcf86cd799439022';
const ROOT = '507f1f77bcf86cd799439077';

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, authorId: AUTHOR, visibility: PostVisibility.FRIENDS, visibilityUserIds: [] as string[], type: 'STORY', communityId: null,
  expiresAt: null, isQuote: false, repostOfId: null, originalRepostOfId: null, commentsDisabled: false, deletedAt: null, ...over,
});

type Relation = { readonly friends?: boolean; readonly directContact?: boolean; readonly blocked?: boolean };

const prismaFor = (posts: readonly ReturnType<typeof row>[], { friends, directContact, blocked }: Relation) => ({
  post: { findFirst: jest.fn(async ({ where }: any) => posts.find((post) => post.id === where.id) ?? null) },
  userRelation: { findUnique: async () => null, findMany: async () => [] },
  user: { ...noBlockUserDelegate(), findMany: usableAccountsFindMany(), findFirst: async () => (blocked ? { id: AUTHOR } : null) },
  friendRequest: { findFirst: async () => (friends ? { id: 'f', status: 'accepted', respondedAt: new Date(), updatedAt: new Date() } : null), findMany: async () => [] },
  communityMember: { findMany: async () => [], findFirst: async () => null },
  postMention: { findFirst: async () => null, findUnique: async () => null, findMany: async () => [] },
  participant: { findMany: async () => (directContact ? [{ conversationId: 'dm' }] : []), findFirst: async () => (directContact ? { id: 'p' } : null) },
}) as any;

const reacts = async (post: ReturnType<typeof row>, relation: Relation, also: readonly ReturnType<typeof row>[] = []) =>
  (await resolveReactionTarget(prismaFor([post, ...also], relation), post.id, VIEWER))?.id ?? null;

describe('resolveReactionTarget', () => {
  it('un contact de conversation directe réagit à une story « Amis » qu’il voit, même sans amitié acceptée', async () => {
    expect(await reacts(row(STORY), { directContact: true })).toBe(STORY);
  });

  it('un ami accepté réagit comme avant', async () => {
    expect(await reacts(row(STORY), { friends: true })).toBe(STORY);
  });

  it('qui ne voit pas la story n’y réagit pas : inconnu, exclu nommément, hors de la liste, archive privée', async () => {
    expect(await reacts(row(STORY), {})).toBeNull();
    expect(await reacts(row(STORY, { visibility: PostVisibility.EXCEPT, visibilityUserIds: [VIEWER] }), { directContact: true })).toBeNull();
    expect(await reacts(row(STORY, { visibility: PostVisibility.ONLY, visibilityUserIds: [] }), { directContact: true })).toBeNull();
    expect(await reacts(row(STORY, { visibility: PostVisibility.PRIVATE }), { directContact: true })).toBeNull();
  });

  it('un blocage ferme la réaction du contact direct', async () => {
    expect(await reacts(row(STORY), { directContact: true, blocked: true })).toBeNull();
  });

  it('une publication, un réel et une humeur gardent les amis stricts', async () => {
    for (const type of ['POST', 'REEL', 'STATUS']) {
      expect(await reacts(row(STORY, { type }), { directContact: true })).toBeNull();
    }
  });

  it('une publication partagée en story se touche par la story, jamais par sa propre adresse', async () => {
    const root = row(ROOT, { type: 'POST' });
    const shared = row(STORY, { repostOfId: ROOT, originalRepostOfId: ROOT });
    expect(await reacts(shared, { directContact: true }, [root])).toBe(ROOT);
    expect(await reacts(root, { directContact: true })).toBeNull();
  });

  it('commenter ne change pas : la cible d’interaction reste fermée au contact direct', async () => {
    expect(await resolveInteractionTarget(prismaFor([row(STORY)], { directContact: true }), STORY, VIEWER)).toBeNull();
  });
});
