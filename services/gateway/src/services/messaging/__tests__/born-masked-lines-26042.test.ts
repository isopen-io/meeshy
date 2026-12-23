/**
 * #26042 — ce qu'une ligne née masquée laisse autour d'elle : la citation qu'en fait l'auteur, le rang de la
 * conversation, le curseur de lecture et de remise. Les doubles ÉVALUENT les `where`.
 */
import { withVisibleRank, withoutBornMaskedQuotes } from '../bornMaskedLines';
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
});

describe('le rang servi', () => {
  const row = { id: CONV, createdAt: HOUR(1), lastMessageAt: HOUR(12) };

  it('ignore la ligne née masquée : dernier message visible, sinon la naissance de la conversation', async () => {
    const masks = [mask('phantom', BORN_MASKED_AT)];
    expect(await withVisibleRank(world(masks, [line('seen', 8), born('phantom', 12)]), READER, [row])).toEqual([{ ...row, lastMessageAt: HOUR(8) }]);
    expect(await withVisibleRank(world(masks, [born('phantom', 12)]), READER, [row])).toEqual([{ ...row, lastMessageAt: HOUR(1) }]);
  });

  it('un message visible plus récent rend le rang ordinaire ; l’auteur garde le sien', async () => {
    const masks = [mask('phantom', BORN_MASKED_AT)];
    expect(await withVisibleRank(world(masks, [born('phantom', 9), line('seen', 12)]), READER, [row])).toEqual([row]);
    expect(await withVisibleRank(world(masks, [born('phantom', 12)]), AUTHOR, [row])).toEqual([row]);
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
