import { beforeEach, describe, expect, it } from '@jest/globals';
import { matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import { settleWrittenMessage } from '../../messaging/writtenRegimeSettlement';
import { PURGE_AT_ONCE, rearmPurgeForLateMessage } from '../immediatePurge';
import { sealMessageIfConversationObsoleted } from '../obsoleteMessageSeal';

const CLOSED = new Date('2026-12-26T10:00:00.000Z');

const world = (over: MongoDocument, { writes = true } = {}) => {
  const conversation: MongoDocument = { id: 'dm1', deletedAt: CLOSED, purgeAfter: null, encryptionMode: null, ...over };
  const message: MongoDocument = { id: 'late', conversationId: 'dm1', deletedAt: null };
  const updateManyOf = (row: MongoDocument) => async ({ where, data }: { where: MongoDocument; data: MongoDocument }) => {
    if (!matchesMongoWhere(row, where)) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  };
  const prisma = {
    conversation: {
      findUnique: async () => conversation,
      updateMany: writes ? updateManyOf(conversation) : async () => { throw new Error('mongo down'); },
    },
    message: { updateMany: updateManyOf(message) },
  };
  return { prisma: prisma as never, conversation, message };
};

const SEALS = [
  ['avis et appel', (prisma: never) => sealMessageIfConversationObsoleted(prisma, { conversationId: 'dm1', messageId: 'late' }), true],
  ['envoi', (prisma: never) => settleWrittenMessage(prisma, { conversationId: 'dm1', messageId: 'late', sealedByDevice: false }), 'obsoleted'],
] as const;

describe.each(SEALS)('un message écrit APRÈS la purge de sa conversation (#24284) : %s', (_site, seal, sealed) => {
  let w: ReturnType<typeof world>;
  beforeEach(() => { w = world({}); });

  it('naît effacé, et la purge se réarme : personne d’autre ne reviendrait l’effacer', async () => {
    await expect(seal(w.prisma)).resolves.toBe(sealed);
    expect(w.message.deletedAt).toEqual(CLOSED);
    expect(w.conversation.purgeAfter).toEqual(PURGE_AT_ONCE);
  });

  it('avant la purge, son échéance ne bouge pas', async () => {
    const due = new Date('2026-12-28T10:00:00.000Z');
    w = world({ purgeAfter: due });
    await expect(seal(w.prisma)).resolves.toBe(sealed);
    expect(w.conversation.purgeAfter).toEqual(due);
  });

  it('une purge qui ne se réarme pas ne fait pas partir le message', async () => {
    w = world({}, { writes: false });
    await expect(seal(w.prisma)).resolves.toBe(sealed);
    expect(w.message.deletedAt).toEqual(CLOSED);
  });

  it('dans une conversation vivante, rien n’est touché', async () => {
    w = world({ deletedAt: null });
    await expect(seal(w.prisma)).resolves.not.toBe(sealed);
    expect(w.conversation.purgeAfter).toBeNull();
    expect(w.message.deletedAt).toBeNull();
  });
});

it('ne marque jamais une conversation VIVANTE, même appelée à tort', async () => {
  const living = world({ deletedAt: null });
  await rearmPurgeForLateMessage(living.prisma, 'dm1');
  expect(living.conversation.purgeAfter).toBeNull();
});
