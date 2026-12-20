import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { withTextScaleStep } from '@meeshy/shared/types/message-text-scale';

import { commentRepliesQueryKey } from './comment-replies';
import { postQueryKey } from './publication-detail';
import { commentsQueryKey, flattenCommentPages, performComment, type CommentInfiniteData } from './publication-comments';
import { ownerPresent } from '@/test-support/comment-owner';

/**
 * LE PALIER DE TAILLE D'UN COMMENTAIRE PART AVEC LUI (#23153, #24745) — le glissé sur Envoyer du composeur de
 * commentaire pose le palier sur `effectFlags` (bits 20 à 22) ; il voyage dans le corps (`CreateCommentSchema.effectFlags`)
 * et la rangée PROVISOIRE le porte déjà, pour que l'auteur voie sa taille avant la confirmation. Sans palier, la clé
 * n'est pas posée.
 */
const author = { id: 'u-me', username: 'moi', displayName: 'Moi', avatar: null };
const SCALED = withTextScaleStep(0, 3);

const pendingTransport = () => {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const transport = {
    request: (request: { method: string; path: string; body?: unknown }) => {
      calls.push(request);
      return new Promise(() => undefined);
    },
  };
  return { calls, transport };
};

const freshCaches = (postId: string) => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(commentsQueryKey(postId), { pages: [{ comments: [], pagination: { limit: 20, hasMore: false, nextCursor: null } }], pageParams: [undefined] });
  queryClient.setQueryData(postQueryKey(postId), { id: postId, commentCount: 0 });
  return queryClient;
};

describe('performComment — le palier de taille', () => {
  test('un commentaire de premier niveau porte `effectFlags` dans le corps et sur la rangée provisoire', async () => {
    const queryClient = freshCaches('p1');
    const { calls, transport } = pendingTransport();
    void performComment({ postId: 'p1', content: 'Bravo', author, effectFlags: SCALED, deps: { source: 'gateway', transport: transport as never, queryClient, owner: ownerPresent } });
    await Promise.resolve();
    expect(calls[0]?.body).toEqual({ content: 'Bravo', effectFlags: SCALED });
    expect(flattenCommentPages(queryClient.getQueryData<CommentInfiniteData>(commentsQueryKey('p1')))[0]?.effectFlags).toBe(SCALED);
  });

  test('une réponse le porte aussi', async () => {
    const queryClient = freshCaches('p1');
    const { calls, transport } = pendingTransport();
    void performComment({ postId: 'p1', content: 'Oui', parentId: 'c-root', author, effectFlags: SCALED, deps: { source: 'gateway', transport: transport as never, queryClient, owner: ownerPresent } });
    await Promise.resolve();
    expect(calls[0]?.body).toEqual({ content: 'Oui', parentId: 'c-root', effectFlags: SCALED });
    expect(flattenCommentPages(queryClient.getQueryData<CommentInfiniteData>(commentRepliesQueryKey('p1', 'c-root')))[0]?.effectFlags).toBe(SCALED);
  });

  test('sans palier, aucune clé n’est posée', async () => {
    const queryClient = freshCaches('p1');
    const { calls, transport } = pendingTransport();
    void performComment({ postId: 'p1', content: 'Simple', author, effectFlags: 0, deps: { source: 'gateway', transport: transport as never, queryClient, owner: ownerPresent } });
    await Promise.resolve();
    expect(calls[0]?.body).toEqual({ content: 'Simple' });
  });
});
