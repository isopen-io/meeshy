/**
 * #26042 — ce que son auteur fait d'une ligne née masquée (y réagir, l'épingler, la retirer) n'écrit rien sur la ligne
 * partagée de la conversation et n'annonce rien à l'autre ; seule l'horloge de l'auteur bouge.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

jest.mock('../../../utils/logger-enhanced', () => {
  const quiet = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
  return { enhancedLogger: { ...quiet, child: () => quiet } };
});

import { ReactionService } from '../../../services/ReactionService';
import { AttachmentReactionService } from '../../../services/AttachmentReactionService';
import { announceConversationActivity } from '../../../services/conversations/conversationActivity';
import { applyMessageRemovalEffects } from '../../../services/messaging/messageRemovalEffects';
import { applyMessageEditEffects } from '../../../services/messaging/messageEditEffects';
import { conversationMessageStatsService } from '../../../services/ConversationMessageStatsService';
import { emitConversationPreviewUpdate } from '../../../socketio/emitConversationPreviewUpdate';
import { emitUnreadCountsToRecipients } from '../../../socketio/emitUnreadCountsToRecipients';
import { BORN_MASKED_AT } from '../../../socketio/maskedReaders';

const AUTHOR = '507f1f77bcf86cd799439011';
const BLOCKER = '507f1f77bcf86cd799439012';
const CONV = '507f1f77bcf86cd799439013';
const PHANTOM = '507f1f77bcf86cd799439014';
const SEEN = '507f1f77bcf86cd799439015';
const AT = (h: number) => new Date(Date.UTC(2026, 11, 22, h));
const MASK = { userId: BLOCKER, messageId: PHANTOM, deletedAt: BORN_MASKED_AT };

const member = (userId: string) => ({
  id: `p-${userId}`, userId, conversationId: CONV, isActive: true, bannedAt: null, role: 'member', joinedAt: AT(0), shareLinkId: null, historyVisibleFrom: null,
  permissions: null, anonymousSession: null, user: { id: userId, role: 'USER', systemLanguage: 'fr' },
});

function monde({ masked = true, unreadable = false, rank = 12 } = {}) {
  const writes: MongoDocument[] = [];
  const own: MongoDocument[] = [];
  const emitted: { room: string; event: string }[] = [];
  const masks = masked ? [MASK] : [];
  const line = (id: string, h: number) => ({
    id, conversationId: CONV, senderId: `p-${AUTHOR}`, sender: member(AUTHOR), content: 'Coucou', originalLanguage: 'fr', messageType: 'text', messageSource: 'user',
    deletedAt: null, createdAt: AT(h), attachments: [], translations: null, userDeletions: masks.filter((row) => row.messageId === id),
    conversation: { id: CONV, isActive: true, closedAt: null, encryptionMode: 'server', participants: [member(AUTHOR), member(BLOCKER)] },
  });
  const lines = [line(PHANTOM, 12), line(SEEN, 8)];
  const pick = async ({ where, skip = 0 }: { where: MongoDocument; skip?: number }) => lines.filter((row) => matchesMongoWhere(row, where)).slice(skip);
  const reaction = { id: 'r1', messageId: PHANTOM, participantId: `p-${AUTHOR}`, emoji: '🔥', createdAt: AT(13), updatedAt: AT(13), participant: { userId: AUTHOR }, message: lines[0] };
  const write = async ({ data }: { data: MongoDocument }) => { writes.push(data); return { count: 1 }; };
  const prisma: Record<string, unknown> = {
    conversation: {
      update: write, updateMany: write,
      findUnique: async () => ({ id: CONV, type: 'direct', lastMessageAt: AT(rank), createdAt: AT(0), lastReactionId: null, activeCallId: null, lastActivityAt: null }),
    },
    ownConversationClock: { upsert: async ({ update }: { update: MongoDocument }) => { own.push(update); }, updateMany: async ({ data }: { data: MongoDocument }) => { own.push(data); }, findMany: async () => [] },
    participant: { findMany: async () => [member(AUTHOR), member(BLOCKER)], findFirst: async () => member(AUTHOR) },
    message: { findUnique: async ({ where }: { where: { id: string } }) => lines.find(({ id }) => id === where.id) ?? null, findFirst: async (args: never) => (await pick(args))[0] ?? null, findMany: pick, findRaw: async () => [], update: async () => ({}) },
    reaction: { findFirst: async () => null, count: async () => 0, groupBy: async () => [], create: async () => reaction, findUnique: async () => reaction, findMany: async () => [], deleteMany: async () => ({ count: 1 }) },
    attachmentReaction: { findUnique: async () => null, findFirst: async () => null, count: async () => 0, groupBy: async () => [], findMany: async () => [], upsert: async () => reaction, create: async () => reaction },
    messageAttachment: { findFirst: async () => ({ id: 'a1', messageId: PHANTOM }), findUnique: async () => ({ id: 'a1', messageId: PHANTOM }), update: async () => ({}) },
    userMessageDeletion: { findMany: async ({ where }: { where: MongoDocument }) => { if (unreadable) throw new Error('db'); return masks.filter((row) => matchesMongoWhere(row, where)); } },
    userConversationPreferences: { findMany: async () => [] }, conversationShareLink: { findMany: async () => [] },
    $runCommandRaw: async () => ({ ok: 1 }),
    notification: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) }, trackingLink: { updateMany: async () => ({ count: 0 }) },
  };
  prisma.$transaction = async (run: (tx: unknown) => Promise<unknown>) => run(prisma);
  const io = { to: (room: string) => ({ emit: (event: string) => { emitted.push({ room, event }); } }) } as never;
  const reached = () => emitted.map(({ room }) => room);
  return { prisma: prisma as never, io, writes, own, reached };
}

const removed = { id: PHANTOM, conversationId: CONV, senderId: `p-${AUTHOR}`, senderUserId: AUTHOR, messageType: 'text', attachmentMimeTypes: [] };

describe('réagir', () => {
  it.each([[true], [false]])('ligne masquée : %s', async (masked) => {
    const m = monde({ masked });
    await new ReactionService(m.prisma).addReaction({ messageId: PHANTOM, participantId: `p-${AUTHOR}`, emoji: '🔥' });
    expect(m.writes.length > 0).toBe(!masked);
    expect(m.own).toEqual(masked ? [{ activityAt: AT(13), reactionAt: AT(13), reactionId: 'r1' }] : []);
  });

  it('retirer sa réaction ne l’oublie que chez soi', async () => {
    const m = monde();
    const service = new ReactionService(m.prisma);
    (m.prisma as { reaction: Record<string, unknown> }).reaction.findFirst = async () => ({ id: 'r1', participant: { userId: AUTHOR }, message: { conversationId: CONV, userDeletions: [MASK] } });
    await service.removeReaction({ messageId: PHANTOM, participantId: `p-${AUTHOR}`, emoji: '🔥' });
    expect(m.writes).toEqual([]);
    expect(m.own).toEqual([{ reactionId: null }]);
  });

  it.each([[true], [false]])('sur la pièce jointe, ligne masquée : %s', async (masked) => {
    const m = monde({ masked });
    await new AttachmentReactionService(m.prisma).addAttachmentReaction({ attachmentId: 'a1', messageId: PHANTOM, participantId: `p-${AUTHOR}`, emoji: '🔥' } as never);
    expect(m.writes.length > 0).toBe(!masked);
    expect(m.own).toHaveLength(masked ? 1 : 0);
  });
});

describe('annoncer une activité (réaction, épingle)', () => {
  it.each([
    ['masquée', { masked: true }, [`user:${AUTHOR}`], 0],
    ['ordinaire', { masked: false }, [`user:${AUTHOR}`, `user:${BLOCKER}`], 1],
  ])('ligne %s', async (_label, opts, rooms, shared) => {
    const m = monde(opts);
    await announceConversationActivity({ prisma: m.prisma, io: m.io, conversationId: CONV, at: AT(14), updatedByUserId: AUTHOR, about: { messageId: PHANTOM, bornMasked: opts.masked } });
    expect(m.reached().sort()).toEqual(rooms);
    expect(m.writes).toHaveLength(shared);
  });

  it('masque illisible : personne ne reçoit rien', async () => {
    const m = monde({ unreadable: true });
    await announceConversationActivity({ prisma: m.prisma, io: m.io, conversationId: CONV, at: AT(14), updatedByUserId: AUTHOR, about: { messageId: PHANTOM, bornMasked: true } });
    expect(m.reached()).toEqual([]);
  });
});

describe('retirer', () => {
  it('sa ligne masquée : compteurs et rang partagés intacts, son horloge recule', async () => {
    const debit = jest.spyOn(conversationMessageStatsService, 'onMessageDeleted').mockResolvedValue(undefined as never);
    const m = monde();
    await applyMessageRemovalEffects(m.prisma, removed);
    expect(debit).not.toHaveBeenCalled();
    expect(m.writes).toEqual([]);
    expect(m.own).toEqual([{ lineAt: AT(12) }]);
    debit.mockRestore();
  });

  it('une ligne ordinaire : le rang partagé saute la ligne masquée qui la suit', async () => {
    const debit = jest.spyOn(conversationMessageStatsService, 'onMessageDeleted').mockResolvedValue(undefined as never);
    const m = monde();
    await applyMessageRemovalEffects(m.prisma, { ...removed, id: 'ordinaire' });
    expect(debit).toHaveBeenCalledTimes(1);
    expect(m.writes).toEqual([{ lastMessageAt: AT(8) }]);
    debit.mockRestore();
  });

  it('masque illisible, ligne ordinaire : compteurs et rang se recalculent quand même, depuis les lignes qui restent', async () => {
    const recount = jest.spyOn(conversationMessageStatsService, 'recomputeIfTracked').mockResolvedValue(undefined);
    const debit = jest.spyOn(conversationMessageStatsService, 'onMessageDeleted').mockResolvedValue(undefined as never);
    const m = monde({ unreadable: true });
    await applyMessageRemovalEffects(m.prisma, { ...removed, id: 'ordinaire' });
    expect(recount).toHaveBeenCalledWith(m.prisma, CONV);
    expect(debit).not.toHaveBeenCalled();
    expect(m.writes).toEqual([{ lastMessageAt: AT(8) }]);
    recount.mockRestore();
    debit.mockRestore();
  });

  it('masque illisible, ligne masquée : le rang partagé, déjà juste, ne se réécrit pas', async () => {
    const recount = jest.spyOn(conversationMessageStatsService, 'recomputeIfTracked').mockResolvedValue(undefined);
    const m = monde({ unreadable: true, rank: 8 });
    await applyMessageRemovalEffects(m.prisma, removed);
    expect(m.writes).toEqual([]);
    expect(m.own).toEqual([{ lineAt: AT(12) }]);
    recount.mockRestore();
  });

  it.each([
    ['masquée', {}, [`user:${AUTHOR}`]],
    ['ordinaire', { masked: false }, [`user:${AUTHOR}`, `user:${BLOCKER}`]],
    ['au masque illisible', { unreadable: true }, []],
  ])('ligne %s : aperçu et pastille', async (_label, opts, rooms) => {
    const preview = monde(opts);
    await emitConversationPreviewUpdate(preview.prisma, preview.io, CONV, AUTHOR, undefined, { about: PHANTOM });
    expect(preview.reached().sort()).toEqual(rooms);

    const badge = monde(opts);
    await emitUnreadCountsToRecipients({
      io: badge.io, prisma: badge.prisma, conversationId: CONV, senderId: `p-${AUTHOR}`, about: PHANTOM,
      readStatusService: { measureUnreadCountsForParticipants: async () => ({ counts: new Map(), unproven: new Set(), complete: true }) } as never,
    });
    expect(badge.reached()).toEqual(rooms.filter((room) => room === `user:${BLOCKER}`));
  });
});

describe('modifier', () => {
  it.each([
    ['masquée : rien ne s’ajuste', {}, 0, 0],
    ['ordinaire : l’écart s’ajuste', { masked: false }, 1, 0],
    ['au masque illisible : on recompte', { unreadable: true }, 0, 1],
  ])('une ligne %s', async (_label, opts, adjusted, recounted) => {
    const adjust = jest.spyOn(conversationMessageStatsService, 'onMessageEdited').mockResolvedValue(undefined as never);
    const recount = jest.spyOn(conversationMessageStatsService, 'recomputeIfTracked').mockResolvedValue(undefined);
    const m = monde(opts);
    await applyMessageEditEffects(m.prisma, { ...removed, previousContent: 'Coucou', content: 'Coucou toi', editedAt: AT(14) } as never);
    expect([adjust.mock.calls.length, recount.mock.calls.length]).toEqual([adjusted, recounted]);
    adjust.mockRestore();
    recount.mockRestore();
  });
});

it('recompter les statistiques d’une conversation ignore la ligne née masquée', async () => {
  const m = monde();
  const kept: MongoDocument[] = [];
  Object.assign(m.prisma as object, { conversationMessageStats: { upsert: async ({ create }: { create: MongoDocument }) => { kept.push(create); return create; } } });
  await conversationMessageStatsService.recompute(m.prisma, CONV);
  expect(kept).toEqual([expect.objectContaining({ totalMessages: 1 })]);
});
