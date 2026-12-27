/**
 * QUI LIT un sticker de bibliothèque (#23143) : le propriétaire ; le lecteur d'un message qui le cite, sous la
 * règle des pièces jointes ; l'audience d'une publication qui le cite, sous la loi de la publication ;
 * personne d'autre. Un sticker masqué par la modération n'est servi à personne.
 *
 * Les deux lois déléguées (pièce jointe, publication) ont leurs propres témoins : ici, on prouve QUI est
 * interrogé, sur QUOI, et que leur verdict décide.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const resolveMessageReadVerdict = jest.fn<(...args: unknown[]) => Promise<'allow' | 'forbidden' | 'gone'>>();
const canUserConsumePost = jest.fn<(...args: unknown[]) => Promise<boolean>>();

jest.mock('../../attachments/attachmentReadVerdict', () => ({ resolveMessageReadVerdict: (...args: unknown[]) => resolveMessageReadVerdict(...args) }));
jest.mock('../../posts/postVisibility', () => ({ canUserConsumePost: (...args: unknown[]) => canUserConsumePost(...args) }));

import { mayReadUserSticker, STICKER_READ_MESSAGE_PROBES, STICKER_READ_POST_PROBES } from '../userStickerReadAccess';
import type { StickerCitationsOfRow } from '../UserStickerCitations';
import type { StickerReader } from '../stickerFileSignature';
import { matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';

const OWNER = '65f0c0ffee0000000000a11c';
const BOB = '65f0c0ffee0000000000b0b0';
const GUEST = '65f0c0ffee0000000000c0e5';
const ROW = '65f0c0ffee00000000000aa1';
const CONV = '65f0c0ffee00000000000c01';
const OTHER_CONV = '65f0c0ffee00000000000c02';
const MESSAGE = '65f0c0ffee00000000000e01';
const POST = '65f0c0ffee00000000000f01';
const COMMENT = '65f0c0ffee00000000000f02';
const NOW = new Date('2026-12-11T10:00:00Z');

const bob: StickerReader = { kind: 'user', userId: BOB };
const owner: StickerReader = { kind: 'user', userId: OWNER };

type World = {
  readonly cited?: StickerCitationsOfRow;
  readonly memberOf?: readonly string[];
  readonly posts?: readonly Record<string, unknown>[];
  /** Un commentaire vivant n'a AUCUNE clé `deletedAt` : ses créateurs ne l'écrivent pas. */
  readonly liveComments?: readonly string[];
  readonly deletedComments?: readonly string[];
  readonly commentPost?: string;
};

function world(seed: World = {}) {
  const participantFindMany = jest.fn(async (args: { where: { conversationId: { in: string[] } } }) =>
    (seed.memberOf ?? []).filter((id) => args.where.conversationId.in.includes(id)).map((conversationId) => ({ conversationId })),
  );
  const postFindMany = jest.fn(async (args: { where: { id: { in: string[] } } }) => (seed.posts ?? []).filter((row) => args.where.id.in.includes(String(row.id))));
  const comments: readonly MongoDocument[] = [
    ...(seed.liveComments ?? []).map((id) => ({ id, postId: seed.commentPost ?? POST })),
    ...(seed.deletedComments ?? []).map((id) => ({ id, postId: seed.commentPost ?? POST, deletedAt: NOW })),
  ];
  const commentFindMany = jest.fn(async (args: { where: MongoDocument }) => comments.filter((row) => matchesMongoWhere(row, args.where)));
  const prisma = { participant: { findMany: participantFindMany }, post: { findMany: postFindMany }, postComment: { findMany: commentFindMany } };
  const readersOf = jest.fn(async () => seed.cited ?? { messages: [], posts: [] });
  const read = (reader: StickerReader, sticker: Record<string, unknown> = {}, ownerStillKeepsIt = true) =>
    mayReadUserSticker(prisma as never, { readersOf }, { sticker: { id: ROW, userId: OWNER, moderationHiddenAt: null, ...sticker }, reader, ownerStillKeepsIt, now: NOW });
  return { read, participantFindMany, postFindMany, readersOf };
}

const post = (extra: Record<string, unknown> = {}) => ({
  id: POST, authorId: BOB, visibility: 'PUBLIC', visibilityUserIds: [], expiresAt: null, communityId: null, deletedAt: null, moderationHiddenAt: null, ...extra,
});

beforeEach(() => {
  resolveMessageReadVerdict.mockReset();
  canUserConsumePost.mockReset();
});

describe('mayReadUserSticker — le propriétaire', () => {
  it('lit son sticker sans qu’aucune citation ne soit lue', async () => {
    const { read, readersOf } = world();

    expect(await read(owner)).toBe(true);
    expect(readersOf).not.toHaveBeenCalled();
  });

  it('ne le lit plus au titre de la propriété une fois retiré de sa bibliothèque', async () => {
    expect(await world().read(owner, {}, false)).toBe(false);
  });

  it('ne lit pas un sticker que la modération a retiré, et personne ne le lit', async () => {
    resolveMessageReadVerdict.mockResolvedValue('allow');
    const { read } = world({ cited: { messages: [{ conversationId: CONV, messageId: MESSAGE }], posts: [] }, memberOf: [CONV] });

    expect(await read(owner, { moderationHiddenAt: NOW })).toBe(false);
    expect(await read(bob, { moderationHiddenAt: NOW })).toBe(false);
  });
});

describe('mayReadUserSticker — un message qui le cite', () => {
  it('sert le membre d’une conversation qui le cite, sous la règle des pièces jointes', async () => {
    resolveMessageReadVerdict.mockResolvedValue('allow');
    const { read } = world({ cited: { messages: [{ conversationId: CONV, messageId: MESSAGE }], posts: [] }, memberOf: [CONV] });

    expect(await read(bob)).toBe(true);
    expect(resolveMessageReadVerdict).toHaveBeenCalledWith(expect.anything(), { messageId: MESSAGE, reader: { userId: BOB }, now: NOW });
  });

  it('refuse un non-membre sans rejouer aucun message', async () => {
    const { read } = world({ cited: { messages: [{ conversationId: CONV, messageId: MESSAGE }], posts: [] }, memberOf: [OTHER_CONV] });

    expect(await read(bob)).toBe(false);
    expect(resolveMessageReadVerdict).not.toHaveBeenCalled();
  });

  it('refuse un ex-membre, un banni ou un message rappelé : la règle des pièces jointes le dit', async () => {
    resolveMessageReadVerdict.mockResolvedValueOnce('forbidden').mockResolvedValueOnce('gone');
    const { read } = world({
      cited: { messages: [{ conversationId: CONV, messageId: MESSAGE }, { conversationId: CONV, messageId: '65f0c0ffee00000000000e02' }], posts: [] },
      memberOf: [CONV],
    });

    expect(await read(bob)).toBe(false);
  });

  it('cherche la participation d’un invité de lien par son id, jamais par un userId', async () => {
    resolveMessageReadVerdict.mockResolvedValue('allow');
    const { read, participantFindMany } = world({ cited: { messages: [{ conversationId: CONV, messageId: MESSAGE }], posts: [] }, memberOf: [CONV] });

    expect(await read({ kind: 'participant', participantId: GUEST })).toBe(true);
    expect(participantFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ conversationId: { in: [CONV] }, id: GUEST, isActive: true }) }),
    );
    expect(participantFindMany.mock.calls[0]?.[0].where).not.toHaveProperty('userId');
    expect(resolveMessageReadVerdict).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ reader: { participantId: GUEST } }));
  });

  it(`ne rejoue pas plus de ${STICKER_READ_MESSAGE_PROBES} messages`, async () => {
    resolveMessageReadVerdict.mockResolvedValue('gone');
    const messages = Array.from({ length: STICKER_READ_MESSAGE_PROBES + 4 }, (_, i) => ({ conversationId: CONV, messageId: `65f0c0ffee0000000000e1${String(i).padStart(2, '0')}` }));
    const { read } = world({ cited: { messages, posts: [] }, memberOf: [CONV] });

    expect(await read(bob)).toBe(false);
    expect(resolveMessageReadVerdict).toHaveBeenCalledTimes(STICKER_READ_MESSAGE_PROBES);
  });
});

describe('mayReadUserSticker — une publication qui le cite', () => {
  it('sert l’audience de la publication, sous la loi de la publication', async () => {
    canUserConsumePost.mockResolvedValue(true);
    const { read } = world({ cited: { messages: [], posts: [{ postId: POST, commentId: null }] }, posts: [post()] });

    expect(await read(bob)).toBe(true);
    expect(canUserConsumePost).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: POST }), BOB);
  });

  it('refuse qui la loi de la publication refuse', async () => {
    canUserConsumePost.mockResolvedValue(false);
    const { read } = world({ cited: { messages: [], posts: [{ postId: POST, commentId: null }] }, posts: [post({ visibility: 'FRIENDS' })] });

    expect(await read(bob)).toBe(false);
  });

  it('ne sert rien d’une publication supprimée, masquée par la modération ou expirée', async () => {
    canUserConsumePost.mockResolvedValue(true);
    const cited = { messages: [], posts: [{ postId: POST, commentId: null }] };

    expect(await world({ cited, posts: [post({ deletedAt: NOW })] }).read(bob)).toBe(false);
    expect(await world({ cited, posts: [post({ moderationHiddenAt: NOW })] }).read(bob)).toBe(false);
    expect(await world({ cited, posts: [post({ expiresAt: new Date(NOW.getTime() - 1) })] }).read(bob)).toBe(false);
    expect(canUserConsumePost).not.toHaveBeenCalled();
  });

  it('ne sert rien par un commentaire supprimé', async () => {
    canUserConsumePost.mockResolvedValue(true);
    const cited = { messages: [], posts: [{ postId: POST, commentId: COMMENT }] };

    expect(await world({ cited, posts: [post()], deletedComments: [COMMENT] }).read(bob)).toBe(false);
    expect(await world({ cited, posts: [post()], liveComments: [COMMENT] }).read(bob)).toBe(true);
  });

  it('un commentaire d’une AUTRE publication ne rend pas l’accès à celle que la citation nomme', async () => {
    canUserConsumePost.mockResolvedValue(true);
    const cited = { messages: [], posts: [{ postId: POST, commentId: COMMENT }] };

    expect(await world({ cited, posts: [post()], liveComments: [COMMENT], commentPost: '65f0c0ffee00000000000f09' }).read(bob)).toBe(false);
  });

  it('ne confronte qu’un nombre borné de publications', async () => {
    canUserConsumePost.mockResolvedValue(false);
    const many = Array.from({ length: 40 }, (_, i) => `65f0c0ffee0000000000f1${String(i).padStart(2, '0')}`);
    const { read } = world({ cited: { messages: [], posts: many.map((postId) => ({ postId, commentId: null })) }, posts: many.map((id) => post({ id })) });

    await read(bob);

    expect(canUserConsumePost.mock.calls.length).toBeLessThanOrEqual(STICKER_READ_POST_PROBES);
  });

  it('ne sonde que les conversations où le lecteur est ADMIS (actif, non banni)', async () => {
    const { read, participantFindMany } = world({ cited: { messages: [{ conversationId: CONV, messageId: MESSAGE }], posts: [] }, memberOf: [] });

    await read(bob);

    expect(participantFindMany.mock.calls[0]?.[0].where).toEqual(expect.objectContaining({ userId: BOB, isActive: true }));
  });

  it('un invité de lien n’est jugé que comme un lecteur sans compte', async () => {
    canUserConsumePost.mockResolvedValue(false);
    const { read } = world({ cited: { messages: [], posts: [{ postId: POST, commentId: null }] }, posts: [post()] });

    await read({ kind: 'participant', participantId: GUEST });

    expect(canUserConsumePost).toHaveBeenCalledWith(expect.anything(), expect.anything(), undefined);
  });
});

describe('mayReadUserSticker — personne d’autre', () => {
  it('refuse un tiers quand rien ne cite le sticker', async () => {
    expect(await world().read(bob)).toBe(false);
  });
});
