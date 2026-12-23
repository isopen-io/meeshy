/**
 * #26042 — ce qu'une ligne née masquée laisse autour d'elle : la citation qu'en fait l'auteur, le curseur de lecture et de remise. Les doubles ÉVALUENT les `where`.
 */
import { withoutBornMaskedQuotes } from '../bornMaskedLines';
import { MessageReadStatusService } from '../../MessageReadStatusService';
import { findManyIn, matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import { emptyDirectVisibility } from '../../../routes/conversations/utils/list-viewer-scope';
import { BORN_MASKED_AT } from '../../../socketio/maskedReaders';

const AUTHOR = '507f1f77bcf86cd799439011';
const READER = '507f1f77bcf86cd799439012';
const CONV = '507f1f77bcf86cd799439013';
const HOUR = (h: number) => new Date(Date.UTC(2026, 11, 23, h));

const mask = (messageId: string, deletedAt: Date, conversationId = CONV) => ({ userId: READER, messageId, deletedAt, message: { conversationId } });
const line = (id: string, h: number, userDeletions: MongoDocument[] = []) => ({ id, conversationId: CONV, senderId: 'p-author', deletedAt: null, createdAt: HOUR(h), userDeletions });
const born = (id: string, h: number) => line(id, h, [{ userId: READER, deletedAt: BORN_MASKED_AT }]);

const world = (masks: MongoDocument[], messages: MongoDocument[] = []) => ({
  userMessageDeletion: { findMany: findManyIn(masks).findMany },
  message: {
    findMany: findManyIn(messages).findMany,
    findFirst: async (args: { where: MongoDocument }) =>
      [...messages].filter((row) => matchesMongoWhere(row, args.where)).sort((a, b) => Number(b.createdAt) - Number(a.createdAt))[0] ?? null,
  },
}) as never;

describe('citer sa propre ligne masquée', () => {
  const quoting = [{ id: 'r', replyToId: 'phantom', replyTo: { id: 'phantom', content: 'J’ai besoin d’aide' } }];

  it('la ligne arrive chez l’autre sans citation', async () => {
    expect(await withoutBornMaskedQuotes(world([mask('phantom', BORN_MASKED_AT)]), READER, quoting)).toEqual([{ id: 'r', replyToId: null, replyTo: null }]);
  });

  it('elle reste entière chez son auteur, et chez qui a « supprimé pour lui » le message cité', async () => {
    expect(await withoutBornMaskedQuotes(world([mask('phantom', BORN_MASKED_AT)]), AUTHOR, quoting)).toEqual(quoting);
    expect(await withoutBornMaskedQuotes(world([mask('phantom', HOUR(9))]), READER, quoting)).toEqual(quoting);
  });

  const down = { userMessageDeletion: { findMany: async () => { throw new Error('db'); } } } as never;
  const quote = (from: string, of: string | null) => ({ id: `${from}>${of}`, senderId: `p-${from}`, sender: { id: `p-${from}`, userId: from }, replyToId: `q-${from}-${of}`, replyTo: { id: `q-${from}-${of}`, senderId: of && `p-${of}` } });

  it('masques illisibles : seul se tait ce qu’une ligne masquée pourrait être, quelqu’un d’autre qui se cite lui-même', async () => {
    const page = [quote(AUTHOR, READER), quote(READER, AUTHOR), quote(READER, READER), quote(AUTHOR, AUTHOR), quote(AUTHOR, null)];
    const served = await withoutBornMaskedQuotes(down, READER, page);
    expect(served.map(({ replyTo }) => replyTo !== null)).toEqual([true, true, true, false, false]);
    expect(served.map(({ replyToId }) => replyToId !== null)).toEqual([true, true, true, false, false]);
  });

  it('masques illisibles, une page qui ne porte que l’identifiant cité (synchro, recherche) : l’auteur cité se relit', async () => {
    const authors = findManyIn([{ id: 'mine', senderId: `p-${READER}` }, { id: 'phantom', senderId: `p-${AUTHOR}` }]).findMany;
    const page = ['mine', 'phantom', 'gone'].map((replyToId) => ({ id: `r-${replyToId}`, senderId: `p-${AUTHOR}`, sender: { userId: AUTHOR }, replyToId }));
    const served = await withoutBornMaskedQuotes({ ...(down as object), message: { findMany: authors } } as never, READER, page);
    expect(served.map(({ replyToId }) => replyToId)).toEqual(['mine', null, null]);
  });

  it('masques illisibles, auteurs inconnus : la page se sert, sans ces citations', async () => {
    const plain = { id: 's', replyToId: null, replyTo: null, content: 'Bonjour' };
    expect(await withoutBornMaskedQuotes(down, READER, [...quoting, plain])).toEqual([{ id: 'r', replyToId: null, replyTo: null }, plain]);
  });
});

describe('les curseurs exacts', () => {
  const service = (masked: MongoDocument[]) => new MessageReadStatusService({
    message: { findMany: async () => [{ id: 'a' }, { id: 'phantom' }, { id: 'b' }] },
    messageStatusEntry: { findMany: async () => [{ messageId: 'a' }, { messageId: 'b' }] },
    participant: { findUnique: async () => ({ userId: READER }) },
    userMessageDeletion: { findMany: findManyIn(masked).findMany },
  } as never) as unknown as Record<string, (params: object) => Promise<string | null>>;
  const params = { participantId: 'p-reader', conversationId: CONV, since: null };

  it.each(['_computeExactReadCursorTarget', '_computeExactDeliveredCursorTarget'])('%s avance encore quand les masques sont illisibles, sans franchir ce qu’il n’a pas prouvé', async (target) => {
    const broken = service([]);
    (broken as unknown as { prisma: { userMessageDeletion: object } }).prisma.userMessageDeletion = { findMany: async () => { throw new Error('db'); } };
    expect(await broken[target](params)).toBe('a');
  });

  it.each(['_computeExactReadCursorTarget', '_computeExactDeliveredCursorTarget'])('%s passe une ligne que le lecteur a masquée', async (target) => {
    expect(await service([mask('phantom', BORN_MASKED_AT)])[target](params)).toBe('b');
    expect(await service([])[target](params)).toBe('a');
  });
});

describe('une conversation silencieuse', () => {
  const silent = { type: 'direct', firstMessageSentAt: null, participants: [{ userId: AUTHOR, role: 'creator' }, { userId: READER, role: 'member' }] };

  it('n’existe que chez qui l’a créée', () => {
    expect(matchesMongoWhere(silent, { OR: emptyDirectVisibility(AUTHOR) })).toBe(true);
    expect(matchesMongoWhere(silent, { OR: emptyDirectVisibility(READER) })).toBe(false);
  });
});
