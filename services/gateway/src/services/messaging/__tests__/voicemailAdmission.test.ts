import { describe, it, expect, jest } from '@jest/globals';
import { settleVoicemailAttachments } from '../voicemailAdmission';
import { MESSAGE_ATTACHMENT_ORDER } from '../../attachments/attachmentOrder';

const CALL_ID = '65a1b2c3d4e5f60718293a4b';
const ENDED_AT = new Date('2026-12-01T10:00:00.000Z');
const NOW = new Date(ENDED_AT.getTime() + 90_000);

type World = {
  readonly pieces?: ReadonlyArray<{ id: string; voicemailCallId: string | null }>;
  readonly senderUserId?: string | null;
  readonly conversationType?: string | null;
  readonly call?: Record<string, unknown> | null;
  readonly claimed?: number;
};

const missedCall = (overrides: Record<string, unknown> = {}) => ({
  id: CALL_ID,
  conversationId: 'conv-1',
  initiatorId: 'caller',
  mode: 'p2p',
  status: 'missed',
  endReason: 'missed',
  answeredAt: null,
  startedAt: new Date(ENDED_AT.getTime() - 30_000),
  endedAt: ENDED_AT,
  voicemailMessageId: null,
  ...overrides,
});

const fakePrisma = (world: World) => {
  const updateMany = jest.fn(async (_args: unknown) => ({ count: 1 }));
  const claim = jest.fn(async (_args: unknown) => ({ count: world.claimed ?? 1 }));
  return {
    prisma: {
      messageAttachment: {
        findMany: jest.fn(async (_args: unknown) => world.pieces ?? [{ id: 'att-1', voicemailCallId: CALL_ID }]),
        updateMany,
      },
      participant: { findUnique: jest.fn(async () => (world.senderUserId === null ? null : { userId: world.senderUserId ?? 'caller' })) },
      conversation: { findUnique: jest.fn(async () => ({ type: world.conversationType ?? 'direct' })) },
      callSession: {
        findUnique: jest.fn(async () => (world.call === null ? null : world.call ?? missedCall())),
        updateMany: claim,
      },
    },
    updateMany,
    claim,
  };
};

const settle = (world: World) => {
  const fake = fakePrisma(world);
  return settleVoicemailAttachments(fake.prisma as never, {
    messageId: 'msg-1',
    conversationId: 'conv-1',
    senderParticipantId: 'part-1',
    now: NOW,
  }).then((verdict) => ({ verdict, ...fake }));
};

describe('liaison d’une messagerie à son message (#21180)', () => {
  it('rattache la messagerie de l’appelant à l’appel manqué, et réserve l’appel', async () => {
    const { verdict, updateMany, claim } = await settle({});
    expect(verdict).toEqual({ admittedCallId: CALL_ID, demoted: [] });
    expect(updateMany).not.toHaveBeenCalled();
    expect(claim).toHaveBeenCalledWith({
      where: { id: CALL_ID, OR: [{ voicemailMessageId: null }, { voicemailMessageId: { isSet: false } }] },
      data: { voicemailMessageId: 'msg-1' },
    });
  });

  it('ne lit rien de plus quand le message ne porte aucune messagerie', async () => {
    const { verdict, prisma } = await settle({ pieces: [] });
    expect(verdict).toEqual({ admittedCallId: null, demoted: [] });
    expect(prisma.callSession.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ['celui qui n’a pas appelé', { senderUserId: 'callee' }],
    ['un appel décroché', { call: missedCall({ status: 'ended', endReason: 'completed', answeredAt: ENDED_AT }) }],
    ['un appel inconnu', { call: null }],
    ['une conversation de groupe', { conversationType: 'group' }],
    ['un appel trop ancien', { call: missedCall({ endedAt: new Date(NOW.getTime() - 16 * 60_000) }) }],
    ['un appel qui a déjà sa messagerie', { call: missedCall({ voicemailMessageId: 'msg-0' }) }],
    ['une course perdue contre un autre envoi', { claimed: 0 }],
  ])('fait un vocal ordinaire de la messagerie pour %s, sans refuser l’envoi', async (_label, world) => {
    const { verdict, updateMany } = await settle(world as World);
    expect(verdict).toEqual({ admittedCallId: null, demoted: ['att-1'] });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['att-1'] }, messageId: 'msg-1' },
      data: { audioKind: 'voice', voicemailCallId: null },
    });
  });

  it('fait un vocal ordinaire de la messagerie quand l’appel ne peut pas être relu', async () => {
    const fake = fakePrisma({});
    fake.prisma.callSession.findUnique.mockRejectedValueOnce(new Error('mongo down') as never);
    const verdict = await settleVoicemailAttachments(fake.prisma as never, {
      messageId: 'msg-1', conversationId: 'conv-1', senderParticipantId: 'part-1', now: NOW,
    });
    expect(verdict).toEqual({ admittedCallId: null, demoted: ['att-1'] });
    expect(fake.claim).not.toHaveBeenCalled();
  });

  it('rétrograde toute messagerie du message quand la liaison elle-même échoue', async () => {
    const fake = fakePrisma({});
    fake.prisma.messageAttachment.findMany.mockRejectedValueOnce(new Error('mongo down') as never);
    const verdict = await settleVoicemailAttachments(fake.prisma as never, {
      messageId: 'msg-1', conversationId: 'conv-1', senderParticipantId: 'part-1', now: NOW,
    });
    expect(verdict).toEqual({ admittedCallId: null, demoted: [] });
    expect(fake.updateMany).toHaveBeenCalledWith({
      where: { messageId: 'msg-1', audioKind: 'voicemail' },
      data: { audioKind: 'voice', voicemailCallId: null },
    });
    expect(fake.claim).not.toHaveBeenCalled();
  });

  it('ne lève jamais, même quand la rétrogradation de repli échoue aussi', async () => {
    const fake = fakePrisma({});
    fake.prisma.messageAttachment.findMany.mockRejectedValueOnce(new Error('mongo down') as never);
    fake.updateMany.mockRejectedValueOnce(new Error('mongo down') as never);
    await expect(settleVoicemailAttachments(fake.prisma as never, {
      messageId: 'msg-1', conversationId: 'conv-1', senderParticipantId: 'part-1', now: NOW,
    })).resolves.toEqual({ admittedCallId: null, demoted: [] });
  });

  it('n’admet qu’une messagerie par message, la première', async () => {
    const { verdict } = await settle({
      pieces: [{ id: 'att-1', voicemailCallId: CALL_ID }, { id: 'att-2', voicemailCallId: CALL_ID }, { id: 'att-3', voicemailCallId: null }],
    });
    expect(verdict).toEqual({ admittedCallId: CALL_ID, demoted: ['att-2', 'att-3'] });
  });

  it('garde la messagerie quand la liaison du MÊME message est rejouée', async () => {
    const { verdict, updateMany, claim } = await settle({ call: missedCall({ voicemailMessageId: 'msg-1' }), claimed: 0 });
    expect(verdict).toEqual({ admittedCallId: CALL_ID, demoted: [] });
    expect(updateMany).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
  });

  it('élit la messagerie dans l’ordre du composeur', async () => {
    const { prisma } = await settle({});
    expect(prisma.messageAttachment.findMany).toHaveBeenCalledWith(expect.objectContaining({ orderBy: MESSAGE_ATTACHMENT_ORDER }));
  });

  it('rétrograde la messagerie quand un envoi concurrent a déjà réservé l’appel', async () => {
    const { verdict, updateMany } = await settle({ claimed: 0 });
    expect(verdict).toEqual({ admittedCallId: null, demoted: ['att-1'] });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['att-1'] }, messageId: 'msg-1' },
      data: { audioKind: 'voice', voicemailCallId: null },
    });
  });
});

