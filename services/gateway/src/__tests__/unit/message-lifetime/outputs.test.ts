/**
 * #26334 — chaque SORTIE cesse de servir un message échu, à la seconde. Les
 * lectures sont jugées sur leur `where` (échu exclu ; avenir, nul et absent
 * servis), les charges déjà composées sur ce qu'elles emportent encore.
 */
import { conversationLastMessagePreviewQuery } from '../../../routes/conversations/core-selects';
import { withQuoteServedToReader } from '../../../routes/conversations/ephemeralReaderDeadlines';
import { countConversationMessages, getConversationMessages, getConversationMessagesWithDetails } from '../../../routes/links/utils/prisma-queries';
import { AttachmentReactionService } from '../../../services/AttachmentReactionService';
import { ReactionService } from '../../../services/ReactionService';
import { exitProtectedCopy } from '../../../services/messaging/copyExitProtection';
import { servedQuote, servedQuotedMessage } from '../../../services/messaging/servedQuotedMessage';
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

  const replayed = async (row: { readonly deletedAt: Date | null; readonly lifetimeEndsAt: Date }, quote: Record<string, unknown>) => {
    const reply = { messageId: MESSAGE_ID, conversationId: CONV_ID, eventType: 'new', payload: { id: MESSAGE_ID, replyToId: QUOTED_ID, replyTo: { id: QUOTED_ID, ...quote } } } as never;
    const now = { id: QUOTED_ID, createdAt: new Date(), isViewOnce: false, isBlurred: false, effectFlags: 0, ...row };
    const [served] = await withServableQueuedQuotes({ message: { findMany: async () => [now] } } as never, [reply], new Map());
    return (served as unknown as { payload: { replyToId?: unknown; replyTo?: unknown } }).payload;
  };

  it('une réponse rejouée dont le cité vit encore garde sa citation', async () => {
    expect(await replayed({ deletedAt: null, lifetimeEndsAt: soon() }, { content: 'cité' })).toMatchObject({ replyToId: QUOTED_ID, replyTo: { content: 'cité' } });
  });

  // La seconde ligne : supprimé avant l'enfilement, puis arrivé au bout de sa durée. Le rejeu ne dit plus « supprimé ».
  it.each([
    ['du texte', { deletedAt: null }, { content: 'cité' }],
    ['déjà « supprimée »', { deletedAt: new Date(0) }, { content: '', deletedAt: new Date(0).toISOString() }],
  ])('une réponse rejouée dont le cité est échu perd sa citation, partie avec %s', async (_label, row, quote) => {
    const served = await replayed({ ...row, lifetimeEndsAt: past() }, quote);
    expect(served.replyToId).toBe(QUOTED_ID);
    expect(served.replyTo ?? null).toBeNull();
  });
});

describe('ce qui se cite, se copie, se touche', () => {
  const quoted = (lifetimeEndsAt: Date | null) => ({ id: QUOTED_ID, content: 'cité', messageType: 'text', deletedAt: null, lifetimeEndsAt, attachments: [] }) as never;

  it('une citation échue n’existe plus, et une citation vivante se sert', () => {
    const form = { id: QUOTED_ID, content: 'cité' };
    expect(servedQuote(form, quoted(past()))).toBeNull();
    expect(servedQuote(form, quoted(soon()))).toMatchObject(form);
  });

  it('la réponse HTTP d’un envoi rejoué ne rend plus un cité échu, et dit toujours lequel c’était', async () => {
    const answered = await withQuoteServedToReader({} as never, { id: MESSAGE_ID, replyToId: QUOTED_ID, replyTo: quoted(past()) as unknown, metadata: null }, 'p1');
    expect(answered).toEqual({ id: MESSAGE_ID, replyToId: QUOTED_ID, replyTo: null, metadata: null });
  });

  it('la projection appelée sans lui ne ressert ni le texte, ni la forme d’un éphémère échu', () => {
    const served = { ...(quoted(past()) as object), ...servedQuotedMessage(quoted(past())) };
    expect(JSON.stringify(served)).not.toContain('cité');
    expect((served as { expiresAt?: Date | null }).expiresAt ?? null).toBeNull();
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

  it.each([['échu', past, null], ['vivant', soon, { id: QUOTED_ID, content: 'cité' }]] as const)('une réponse dont le cité est %s', (_state, endsAt, expected) => {
    const cited = { id: QUOTED_ID, content: 'cité', messageType: 'text', deletedAt: null, lifetimeEndsAt: endsAt(), attachments: [] };
    const sent = buildMessageNewPayload(
      { id: MESSAGE_ID, conversationId: CONV_ID, senderId: 'p1', content: 'x', createdAt: new Date(0), replyToId: QUOTED_ID, replyTo: cited } as never,
      { conversationId: CONV_ID, translations: [], attachments: [], replyTo: { id: QUOTED_ID, content: 'cité' }, readsDeadline: true } as never,
    );
    expect(sent.replyToId).toBe(QUOTED_ID);
    if (expected === null) expect(sent.replyTo).toBeNull();
    else expect(sent.replyTo).toMatchObject(expected);
  });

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
