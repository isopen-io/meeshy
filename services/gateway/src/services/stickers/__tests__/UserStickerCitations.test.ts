/**
 * LES CITATIONS D'UN STICKER DE BIBLIOTHÈQUE (#23143) — ce qu'un message, un commentaire ou une publication
 * cite, que la lecture d'un tiers confrontera à son lecteur. `record` est la porte d'écriture de l'envoi
 * (G4) et de la migration des anciens messages.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { UserStickerCitations, type StickerCitationSubject } from '../UserStickerCitations';
import { memoryStickerDb, stickerClock } from './stickerLibraryMemoryDb';

const ALICE = '65f0c0ffee0000000000a11c';
const PUBLIC_ID = '0123456789abcdef0123456789abcdef';
const CONVERSATION = '65f0c0ffee00000000000c01';
const MESSAGE = '65f0c0ffee00000000000e01';
const POST = '65f0c0ffee00000000000f01';
const COMMENT = '65f0c0ffee00000000000f02';

function citations() {
  const db = memoryStickerDb();
  db.rows.push({ id: '65f0c0ffee00000000000aa1', userId: ALICE, publicId: PUBLIC_ID, contentHash: 'h', lastUsedAt: new Date(0) });
  const at = stickerClock();
  return { service: new UserStickerCitations({ prisma: db.prisma, now: at }), ...db };
}

const message: StickerCitationSubject = { kind: 'message', conversationId: CONVERSATION, messageId: MESSAGE };

describe('UserStickerCitations.record', () => {
  it('range la citation d’un message avec sa conversation, et marque le sticker cité', async () => {
    const { service, citations: rows, rows: stickers } = citations();

    expect(await service.record({ stickerId: PUBLIC_ID, subject: message })).toEqual({ kind: 'recorded' });

    expect(rows).toEqual([
      expect.objectContaining({ stickerId: '65f0c0ffee00000000000aa1', subject: `message:${MESSAGE}`, conversationId: CONVERSATION, messageId: MESSAGE }),
    ]);
    expect(stickers[0]?.lastCitedAt).toBeInstanceOf(Date);
  });

  it('une même citation ne se range qu’une fois', async () => {
    const { service, citations: rows } = citations();

    await service.record({ stickerId: PUBLIC_ID, subject: message });
    expect(await service.record({ stickerId: PUBLIC_ID, subject: message })).toEqual({ kind: 'already-recorded' });

    expect(rows).toHaveLength(1);
  });

  it('range la citation d’un commentaire avec sa publication, et celle d’une publication', async () => {
    const { service, citations: rows } = citations();

    await service.record({ stickerId: PUBLIC_ID, subject: { kind: 'comment', postId: POST, commentId: COMMENT } });
    await service.record({ stickerId: PUBLIC_ID, subject: { kind: 'post', postId: POST } });

    expect(rows).toEqual([
      expect.objectContaining({ subject: `comment:${COMMENT}`, postId: POST, commentId: COMMENT }),
      expect.objectContaining({ subject: `post:${POST}`, postId: POST }),
    ]);
    expect(rows[1]).not.toHaveProperty('commentId');
  });

  it('ne range rien pour un sticker qui n’existe pas, ou plus', async () => {
    const { service, citations: rows } = citations();

    expect(await service.record({ stickerId: 'f'.repeat(32), subject: message })).toEqual({ kind: 'unknown-sticker' });
    expect(await service.record({ stickerId: 'not-an-id', subject: message })).toEqual({ kind: 'unknown-sticker' });
    expect(rows).toEqual([]);
  });

  it('refuse un sujet dont un identifiant n’est pas celui d’une ligne', async () => {
    const { service, citations: rows } = citations();

    expect(await service.record({ stickerId: PUBLIC_ID, subject: { kind: 'message', conversationId: 'x', messageId: MESSAGE } })).toEqual({
      kind: 'invalid-subject',
    });
    expect(rows).toEqual([]);
  });

  /**
   * La course que la marque ferme : le propriétaire retire le sticker (jamais cité, donc effacé) entre la
   * lecture de `record` et sa marque. La citation ne se range pas : elle nommerait une ligne disparue.
   */
  it('ne cite jamais un sticker effacé entre sa lecture et sa marque', async () => {
    const { service, rows: stickers, citations: rows, prisma } = citations();
    const findFirst = prisma.userSticker.findFirst.bind(prisma.userSticker);
    Object.assign(prisma.userSticker, {
      findFirst: async (args: Parameters<typeof findFirst>[0]) => {
        const found = await findFirst(args);
        stickers.splice(0, stickers.length);
        return found;
      },
    });

    expect(await service.record({ stickerId: PUBLIC_ID, subject: message })).toEqual({ kind: 'unknown-sticker' });
    expect(rows).toEqual([]);
  });

  it('ne cite pas un sticker que la modération a retiré, et ne le marque pas', async () => {
    const { service, rows: stickers, citations: rows } = citations();
    stickers[0] = { ...stickers[0]!, moderationHiddenAt: new Date(0) };

    expect(await service.record({ stickerId: PUBLIC_ID, subject: message })).toEqual({ kind: 'withdrawn' });

    expect(rows).toEqual([]);
    expect(stickers[0]).not.toHaveProperty('lastCitedAt');
  });

  it('ne cite pas un sticker que la modération retire entre sa lecture et sa marque', async () => {
    const { service, rows: stickers, citations: rows, prisma } = citations();
    const findFirst = prisma.userSticker.findFirst.bind(prisma.userSticker);
    Object.assign(prisma.userSticker, {
      findFirst: async (args: Parameters<typeof findFirst>[0]) => {
        const found = await findFirst(args);
        stickers[0] = { ...stickers[0]!, moderationHiddenAt: new Date(0) };
        return found;
      },
    });

    expect((await service.record({ stickerId: PUBLIC_ID, subject: message })).kind).not.toBe('recorded');
    expect(rows).toEqual([]);
  });

  it('cite encore un sticker retiré de la bibliothèque mais gardé : un transfert reste lisible', async () => {
    const { service, rows: stickers, citations: rows } = citations();
    stickers[0] = { ...stickers[0]!, deletedAt: new Date(0), lastCitedAt: new Date(0) };

    expect(await service.record({ stickerId: PUBLIC_ID, subject: message })).toEqual({ kind: 'recorded' });
    expect(rows).toHaveLength(1);
  });
});

describe('UserStickerCitations.readersOf', () => {
  it('rend ce qui cite une ligne, rangé par famille, la plus récente d’abord', async () => {
    const { service } = citations();
    await service.record({ stickerId: PUBLIC_ID, subject: message });
    await service.record({ stickerId: PUBLIC_ID, subject: { kind: 'comment', postId: POST, commentId: COMMENT } });
    await service.record({ stickerId: PUBLIC_ID, subject: { kind: 'post', postId: POST } });

    const read = await service.readersOf('65f0c0ffee00000000000aa1');

    expect(read.messages).toEqual([{ conversationId: CONVERSATION, messageId: MESSAGE }]);
    expect(read.posts).toEqual(expect.arrayContaining([{ postId: POST, commentId: COMMENT }, { postId: POST, commentId: null }]));
    expect(read.posts).toHaveLength(2);
  });

  it('ne rend rien d’une autre ligne, ni d’un identifiant malformé', async () => {
    const { service } = citations();
    await service.record({ stickerId: PUBLIC_ID, subject: message });

    expect(await service.readersOf('65f0c0ffee00000000000aa2')).toEqual({ messages: [], posts: [] });
    expect(await service.readersOf(PUBLIC_ID)).toEqual({ messages: [], posts: [] });
  });
});
