/**
 * #26885 — QUI VOIT UNE STORY PEUT Y RÉAGIR, avec l'emoji de son choix
 * (décision du porteur, 2026-12-30). Toute autre publication garde la règle des
 * amis acceptés, et commenter n'est pas concerné.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { PostVisibility } from '@meeshy/shared/prisma/client';
import { resolveInteractionTarget, resolveOwnReactionTarget, resolveReactionTarget } from '../postVisibility';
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

type Relation = { readonly friends?: boolean; readonly directContact?: boolean; readonly blocked?: boolean; readonly highlighted?: boolean; readonly requestPending?: boolean; readonly reactedOn?: string; readonly named?: boolean };

const prismaFor = (posts: readonly ReturnType<typeof row>[], { friends, directContact, blocked, highlighted, requestPending, reactedOn, named }: Relation) => ({
  postReaction: { findFirst: async ({ where }: any) => (where.userId === VIEWER && where.postId === reactedOn && (where.emoji ?? '👍') === '👍' ? { id: 'r' } : null) },
  storyHighlight: { findFirst: async () => (highlighted ? { id: 'h' } : null) },
  post: { findFirst: jest.fn(async ({ where }: any) => posts.find((post) => post.id === where.id) ?? null) },
  userRelation: { findUnique: async () => null, findMany: async () => [] },
  user: { ...noBlockUserDelegate(), findMany: usableAccountsFindMany(), findFirst: async () => (blocked ? { id: AUTHOR } : null) },
  friendRequest: { findFirst: async () => (friends ? { id: 'f', status: 'accepted', respondedAt: new Date(), updatedAt: new Date() } : null), findMany: async () => [] },
  communityMember: { findMany: async () => [], findFirst: async () => null },
  postMention: { findFirst: async () => (named ? { id: 'm' } : null), findUnique: async () => (named ? { id: 'm', mentionedUserId: VIEWER } : null), findMany: async () => [] },
  participant: { findMany: async () => (directContact ? [{ conversationId: 'dm' }] : []), findFirst: async ({ where }: any) => ((where.OR ? requestPending : directContact) ? { id: 'p' } : null) },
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

  it('une story ne prête pas la publication d’un autre : ni la sienne, ni celle d’un tiers', async () => {
    const root = row(ROOT, { type: 'POST' });
    for (const authorId of [VIEWER, '507f1f77bcf86cd799439099']) {
      const shared = row(STORY, { authorId, visibility: PostVisibility.PUBLIC, repostOfId: ROOT, originalRepostOfId: ROOT });
      expect(await reacts(shared, { directContact: true }, [root])).toBeNull();
    }
  });

  it('une story expirée ne reçoit plus la réaction d’un contact direct, sauf si son auteur l’a mise à la une', async () => {
    const past = row(STORY, { expiresAt: new Date(Date.now() - 1000) });
    expect(await reacts(past, { directContact: true })).toBeNull();
    expect(await reacts(past, { directContact: true, highlighted: true })).toBe(STORY);
    expect(await reacts(row(STORY, { expiresAt: new Date(Date.now() + 60_000) }), { directContact: true })).toBe(STORY);
  });

  it('commenter ne change pas : la cible d’interaction reste fermée au contact direct', async () => {
    expect(await resolveInteractionTarget(prismaFor([row(STORY)], { directContact: true }), STORY, VIEWER)).toBeNull();
  });

  it('une demande de message que l’auteur n’a pas acceptée ne fait pas un contact', async () => {
    expect(await reacts(row(STORY), { directContact: true, requestPending: true })).toBeNull();
  });

  it('une story publique ne prête pas à une demande en attente la publication « Amis » qu’elle montre', async () => {
    const root = row(ROOT, { type: 'POST' });
    const shared = row(STORY, { visibility: PostVisibility.PUBLIC, repostOfId: ROOT, originalRepostOfId: ROOT });
    expect(await reacts(shared, { directContact: true, requestPending: true }, [root])).toBeNull();
    expect(await reacts(shared, { directContact: true }, [root])).toBe(ROOT);
  });

  it('la personne nommée dans la story y réagit, même en attente d’être acceptée', async () => {
    expect(await reacts(row(STORY), { directContact: true, requestPending: true, named: true })).toBe(STORY);
  });

  it('la publication publique d’un tiers, partagée en story, reste ouverte par la story', async () => {
    const root = row(ROOT, { type: 'POST', authorId: '507f1f77bcf86cd799439099', visibility: PostVisibility.PUBLIC });
    expect(await reacts(row(STORY, { repostOfId: ROOT, originalRepostOfId: ROOT }), { directContact: true }, [root])).toBe(ROOT);
  });

  it('un refus ne lit la publication qu’une fois, et ne cherche rien de plus hors d’une story', async () => {
    const missing = prismaFor([], {});
    await resolveReactionTarget(missing, STORY, VIEWER);
    expect(missing.post.findFirst).toHaveBeenCalledTimes(1);

    const post = prismaFor([row(STORY, { type: 'POST' })], { directContact: true });
    const contacts = jest.spyOn(post.participant, 'findMany');
    await resolveReactionTarget(post, STORY, VIEWER);
    expect(post.post.findFirst).toHaveBeenCalledTimes(1);
    expect(contacts).not.toHaveBeenCalled();
  });
});

describe('resolveOwnReactionTarget — on retire toujours la réaction qu’on a posée', () => {
  const undoes = async (post: ReturnType<typeof row>, relation: Relation, also: readonly ReturnType<typeof row>[] = []) =>
    (await resolveOwnReactionTarget(prismaFor([post, ...also], relation), post.id, VIEWER))?.id ?? null;

  it('après un blocage, ou la conversation quittée', async () => {
    expect(await undoes(row(STORY), { directContact: true, blocked: true, reactedOn: STORY })).toBe(STORY);
    expect(await undoes(row(STORY), { reactedOn: STORY })).toBe(STORY);
  });

  it('par la publication elle-même, ou par la story qui la montrait', async () => {
    const root = row(ROOT, { type: 'POST' });
    const shared = row(STORY, { repostOfId: ROOT, originalRepostOfId: ROOT });
    expect(await undoes(root, { reactedOn: ROOT })).toBe(ROOT);
    expect(await undoes(shared, { reactedOn: ROOT }, [root])).toBe(ROOT);
  });

  it('sans réaction à soi, le refus reste celui de la pose', async () => {
    expect(await undoes(row(STORY), {})).toBeNull();
    expect(await undoes(row(STORY), { directContact: true })).toBe(STORY);
  });

  it('un autre emoji que le sien ne retire rien, donc ne rend rien', async () => {
    const closed = prismaFor([row(STORY, { visibility: PostVisibility.PRIVATE })], { reactedOn: STORY });
    expect(await resolveOwnReactionTarget(closed, STORY, VIEWER, '🔥')).toBeNull();
    expect((await resolveOwnReactionTarget(closed, STORY, VIEWER, '👍'))?.id).toBe(STORY);
  });
});
