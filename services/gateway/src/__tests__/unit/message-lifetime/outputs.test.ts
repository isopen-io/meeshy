/**
 * #26334 — chaque SORTIE cesse de servir un message échu, à la seconde. Les
 * lectures sont jugées sur leur `where` (échu exclu ; avenir, nul et absent
 * servis), les charges déjà composées sur ce qu'elles emportent encore.
 */
import { conversationLastMessagePreviewQuery } from '../../../routes/conversations/core-selects';
import { countConversationMessages, getConversationMessages, getConversationMessagesWithDetails } from '../../../routes/links/utils/prisma-queries';
import { AttachmentReactionService } from '../../../services/AttachmentReactionService';
import { ReactionService } from '../../../services/ReactionService';
import { exitProtectedCopy } from '../../../services/messaging/copyExitProtection';
import { servedQuotedMessage } from '../../../services/messaging/servedQuotedMessage';
import { measureUnreadCount } from '../../../services/unreadCountOfParticipant';
import { measureUnreadCounts } from '../../../services/unreadCountsCore';
import { buildMessageNewPayload } from '../../../socketio/messageNewPayload';
import { dropQueuedEntriesWhoseMessageDied } from '../../../socketio/queuedMessageLiveness';
import { withServableQueuedQuotes } from '../../../socketio/drainServedQuote';
import { expectLifetimeFilter } from '../../helpers/lifetime-where';

const MESSAGE_ID = '507f1f77bcf86cd799439011';
const QUOTED_ID = '507f1f77bcf86cd799439012';
const CONV_ID = '507f1f77bcf86cd7994390bb';
const past = () => new Date(Date.now() - 1000);
const soon = () => new Date(Date.now() + 60_000);

const recorder = () => {
  const wheres: unknown[] = [];
  const read = async (args: { where: unknown }) => { wheres.push(args.where); return []; };
  const count = async (args: { where: unknown }) => { wheres.push(args.where); return 0; };
  return { wheres, message: { findMany: read, count } };
};

describe('les lectures', () => {
  it('aperçu de la liste des conversations — et l’heure se relit à chaque appel', () => {
    expectLifetimeFilter(conversationLastMessagePreviewQuery().where);
  });

  it('lien partagé : la page, la page détaillée et le compte', async () => {
    const { wheres, message } = recorder();
    const prisma = { message } as never;
    await getConversationMessages(prisma, CONV_ID, 10, 0);
    await getConversationMessagesWithDetails(prisma, CONV_ID, 10, 0);
    await countConversationMessages(prisma, CONV_ID);
    expect(wheres).toHaveLength(3);
    wheres.forEach(expectLifetimeFilter);
  });

  it('non-lus : pour un membre, et pour toute une audience', async () => {
    const { wheres, message } = recorder();
    const prisma = {
      message,
      conversationReadCursor: { findUnique: async () => null },
      participant: { findFirst: async () => ({ id: 'p1', userId: null, joinedAt: new Date(0) }) },
      userConversationDeletion: { findMany: async () => [], findUnique: async () => null, findFirst: async () => null },
      userMessageDeletion: { findMany: async () => [] },
    } as never;
    await measureUnreadCount(prisma, 'p1', CONV_ID);
    await measureUnreadCounts(prisma, CONV_ID, [{ participantId: 'p1', userId: null, floorMs: null } as never]);
    // Le relevé des avis de capture ne sert qu'à EXCLURE : trop large, il n'ajoute rien au compte.
    const counting = wheres.filter((where) => !JSON.stringify(where).includes('"system"'));
    expect(counting.length).toBeGreaterThanOrEqual(2);
    counting.forEach(expectLifetimeFilter);
  });
});

describe('ce qui attendait', () => {
  const entry = { messageId: MESSAGE_ID, conversationId: CONV_ID, eventType: 'new', payload: { id: MESSAGE_ID, content: 'secret' } } as never;
  const facts = (lifetimeEndsAt: Date | null) => ({
    kind: 'read',
    byId: new Map([[MESSAGE_ID, { deletedAt: null, expiresAt: null, viewOnceBurnedAt: null, lifetimeEndsAt, createdAt: new Date(0), replyToId: null }]]),
  }) as never;

  it('la file hors ligne lâche un message échu, et garde le vivant', () => {
    const gone = dropQueuedEntriesWhoseMessageDied({ entries: [entry], facts: facts(past()) });
    expect(gone.kept).toEqual([]);
    expect(gone.refused.map((refusal) => refusal.cause)).toEqual(['lifetime-ended']);
    expect(dropQueuedEntriesWhoseMessageDied({ entries: [entry], facts: facts(soon()) }).kept).toEqual([entry]);
  });

  it.each([['échu', past, false], ['vivant', soon, true]] as const)('une réponse rejouée dont le cité est %s', async (_state, endsAt, keepsQuote) => {
    const reply = { messageId: MESSAGE_ID, conversationId: CONV_ID, eventType: 'new', payload: { id: MESSAGE_ID, replyToId: QUOTED_ID, replyTo: { id: QUOTED_ID, content: 'cité' } } } as never;
    const row = { id: QUOTED_ID, createdAt: new Date(), deletedAt: null, lifetimeEndsAt: endsAt(), isViewOnce: false, isBlurred: false, effectFlags: 0 };
    const [served] = await withServableQueuedQuotes({ message: { findMany: async () => [row] } } as never, [reply], new Map());
    expect(JSON.stringify(served).includes('cité')).toBe(keepsQuote);
  });
});

describe('ce qui se cite, se copie, se touche', () => {
  const quoted = (lifetimeEndsAt: Date | null) => ({ id: QUOTED_ID, content: 'cité', messageType: 'text', deletedAt: null, lifetimeEndsAt, attachments: [] }) as never;

  it('une citation échue est scellée : ni texte, ni pièce', () => {
    const endedAt = past();
    const served = { ...(quoted(endedAt) as object), ...servedQuotedMessage(quoted(endedAt)) };
    expect(JSON.stringify(served)).not.toContain('cité');
    expect((served as { expiresAt?: Date }).expiresAt).toEqual(endedAt);
    expect(servedQuotedMessage(quoted(soon()))).not.toHaveProperty('deletedAt');
  });

  it('les pièces d’un message échu ne se recopient plus', async () => {
    const source = (lifetimeEndsAt: Date) => ({
      message: { findUnique: async () => ({ isViewOnce: false, isBlurred: false, effectFlags: 0, ephemeralDuration: null, expiresAt: null, forwardedFromId: null, attachments: [], lifetimeEndsAt }) },
    }) as never;
    await expect(exitProtectedCopy(source(past()), { copyAttachmentsFromMessageId: MESSAGE_ID })).rejects.toThrow('copy-attachments:source-unavailable');
    await expect(exitProtectedCopy(source(soon()), { copyAttachmentsFromMessageId: MESSAGE_ID })).resolves.toBeDefined();
  });

  it('on ne réagit plus à un message échu, ni à ses pièces', async () => {
    const row = { id: MESSAGE_ID, conversationId: CONV_ID, deletedAt: null, lifetimeEndsAt: past(), messageType: 'text', metadata: null, sender: { userId: null }, userDeletions: [], conversation: { isActive: true, closedAt: null, encryptionMode: null, participants: [{ id: 'p1' }] } };
    const upsert = jest.fn();
    const prisma = {
      message: { findUnique: async () => row },
      reaction: { upsert, create: upsert, findUnique: async () => null, count: async () => 0 },
      attachmentReaction: { upsert, findUnique: async () => null, count: async () => 0 },
    } as never;
    await expect(new ReactionService(prisma).addReaction({ messageId: MESSAGE_ID, participantId: 'p1', emoji: '👍' } as never)).rejects.toThrow('deleted message');
    await expect(new AttachmentReactionService(prisma).addAttachmentReaction({ attachmentId: 'a1', messageId: MESSAGE_ID, participantId: 'p1', emoji: '👍' })).rejects.toThrow('Message not found');
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe('ce que `message:new` dit de l’échéance', () => {
  const payload = (over: Record<string, unknown>) =>
    buildMessageNewPayload({ id: MESSAGE_ID, conversationId: CONV_ID, senderId: 'p1', content: 'x', createdAt: new Date(0), ...over } as never, { conversationId: CONV_ID, translations: [], attachments: [], replyTo: undefined, readsDeadline: true } as never);

  it('la durée et la date quand elle court', () => {
    const endsAt = soon();
    expect(payload({ lifetimeSeconds: 3600, lifetimeStartedAt: new Date(0), lifetimeEndsAt: endsAt })).toMatchObject({ lifetimeSeconds: 3600, lifetimeEndsAt: endsAt });
  });

  it('la durée seule tant que le minuteur n’est pas parti : la date gravée est le plus tard possible', () => {
    const latest = new Date(Date.now() + 2 * 3600 * 1000);
    const sent = payload({ lifetimeSeconds: 3600, lifetimeStartedAt: null, lifetimeEndsAt: latest });
    expect(sent).toMatchObject({ lifetimeSeconds: 3600 });
    expect((sent as { lifetimeEndsAt?: unknown }).lifetimeEndsAt ?? null).toBeNull();
  });
});
