/**
 * #23142 (G4b) — le texte d'un commentaire-sticker par référence EST celui du sticker : il ne se réécrit
 * pas (comme celui d'un message sticker). Un commentaire à sticker hérité, ou sans sticker, s'édite.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { PostCommentService } from '../../../services/PostCommentService';

const AUTHOR = '507f1f77bcf86cd799439011';
const COMMENT = '507f1f77bcf86cd799439033';
const POST = '507f1f77bcf86cd799439022';

const prismaWith = (metadata: unknown) => {
  const update = jest.fn<any>().mockResolvedValue({ id: COMMENT, postId: POST, content: 'nouveau', media: [] });
  const prisma = {
    postComment: {
      findFirst: jest.fn<any>().mockResolvedValue({ id: COMMENT, postId: POST, authorId: AUTHOR, content: 'Coucou', metadata }),
      update,
    },
    post: { findFirst: jest.fn<any>().mockResolvedValue({ commentsDisabled: false, repostOf: null }) },
    postMedia: { count: jest.fn<any>().mockResolvedValue(0), findMany: jest.fn<any>().mockResolvedValue([]) },
  } as unknown as PrismaClient;
  return { prisma, update };
};

describe('éditer un commentaire-sticker', () => {
  it('le texte d’un commentaire-sticker par référence ne se réécrit pas, et rien ne s’écrit', async () => {
    const { prisma, update } = prismaWith({ sticker: { emoji: '👋', ref: { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋' } } });
    await expect(new PostCommentService(prisma).updateComment(COMMENT, AUTHOR, { content: 'nouveau' })).rejects.toThrow('STICKER_CONTENT_NOT_EDITABLE');
    expect(update).not.toHaveBeenCalled();
  });

  it('un commentaire à sticker HÉRITÉ garde son édition', async () => {
    const { prisma } = prismaWith({ sticker: { emoji: '🔥' } });
    await expect(new PostCommentService(prisma).updateComment(COMMENT, AUTHOR, { content: 'nouveau' })).resolves.not.toThrow();
  });
});
