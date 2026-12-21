import { describe, it, expect, jest } from '@jest/globals';
import { settleVoicemailAttachments } from '../voicemailAdmission';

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

/**
 * Les candidates sont désormais REMISES au jugement, plus relues par lui
 * (#21241) : `neutralizeVoicemailCandidates` les a lues et ramenées au défaut
 * sûr AVANT la liaison. `world.pieces` les décrit comme avant ; c'est leur
 * chemin d'arrivée qui change.
 */
const candidatesOf = (world: World) => world.pieces ?? [{ id: 'att-1', voicemailCallId: CALL_ID }];

const settle = (world: World) => {
  const fake = fakePrisma(world);
  return settleVoicemailAttachments(fake.prisma as never, {
    messageId: 'msg-1',
    conversationId: 'conv-1',
    senderParticipantId: 'part-1',
    now: NOW,
    candidates: candidatesOf(world),
  }).then((verdict) => ({ verdict, ...fake }));
};

describe('liaison d’une messagerie à son message (#21180)', () => {
  it('rattache la messagerie de l’appelant à l’appel manqué, et réserve l’appel', async () => {
    const { verdict, updateMany, claim } = await settle({});
    expect(verdict).toEqual({ admittedCallId: CALL_ID, demoted: [] });
    // LA PROMOTION (#21241) : c'est la seule écriture qui rende une pièce
    // lisible comme messagerie, et elle vient APRÈS le jugement. Ce témoin
    // attestait l'inverse — « aucune écriture » — parce que la pièce arrivait
    // déjà promue par la liaison, ce qui est précisément la fenêtre fermée.
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'att-1', messageId: 'msg-1' },
      data: { audioKind: 'voicemail', voicemailCallId: CALL_ID },
    });
    expect(claim).toHaveBeenCalledWith({
      where: { id: CALL_ID, OR: [{ voicemailMessageId: null }, { voicemailMessageId: { isSet: false } }] },
      data: { voicemailMessageId: 'msg-1' },
    });
  });

  it('ne lit rien de plus quand le message ne porte aucune messagerie', async () => {
    const { verdict, prisma, updateMany } = await settle({ pieces: [] });
    expect(verdict).toEqual({ admittedCallId: null, demoted: [] });
    expect(prisma.callSession.findUnique).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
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
    // AUCUNE écriture : la pièce est au défaut sûr depuis la neutralisation
    // d'avant-liaison, donc « rétrograder » est un no-op par CONSTRUCTION
    // (#21241). `demoted` nomme ce qui RESTE un vocal ordinaire.
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('fait un vocal ordinaire de la messagerie quand l’appel ne peut pas être relu', async () => {
    const fake = fakePrisma({});
    fake.prisma.callSession.findUnique.mockRejectedValueOnce(new Error('mongo down') as never);
    const verdict = await settleVoicemailAttachments(fake.prisma as never, {
      messageId: 'msg-1', conversationId: 'conv-1', senderParticipantId: 'part-1', now: NOW,
      candidates: [{ id: 'att-1', voicemailCallId: CALL_ID }],
    });
    expect(verdict).toEqual({ admittedCallId: null, demoted: ['att-1'] });
    expect(fake.claim).not.toHaveBeenCalled();
    expect(fake.updateMany).not.toHaveBeenCalled();
  });

  // CE TÉMOIN DISAIT « rétrograde toute messagerie du message quand la liaison
  // elle-même échoue » (#21241). Il n'y a plus rien à rétrograder : la seule
  // écriture qui rende une pièce lisible comme messagerie est la PROMOTION, et
  // elle est la dernière instruction du chemin admis. Un échec laisse donc tout
  // au défaut sûr, là où l'ancienne forme devait réparer ce qu'elle avait déjà
  // publié — et son `catch` de repli pouvait échouer à son tour, laissant la
  // pièce promue à tort.
  it('ne promeut rien quand la promotion échoue — la pièce reste un vocal, et l’appel reste réservé', async () => {
    const fake = fakePrisma({});
    fake.updateMany.mockRejectedValueOnce(new Error('mongo down') as never);
    const verdict = await settleVoicemailAttachments(fake.prisma as never, {
      messageId: 'msg-1', conversationId: 'conv-1', senderParticipantId: 'part-1', now: NOW,
      candidates: [{ id: 'att-1', voicemailCallId: CALL_ID }],
    });
    expect(verdict).toEqual({ admittedCallId: null, demoted: [] });
    // L'appel RESTE réservé à CE message : un rejeu du même `messageId` repasse
    // par la branche `replayed` et promeut.
    expect(fake.claim).toHaveBeenCalled();
  });

  it('ne lève jamais, quelle que soit l’écriture qui tombe', async () => {
    const fake = fakePrisma({});
    fake.updateMany.mockRejectedValue(new Error('mongo down') as never);
    fake.claim.mockRejectedValue(new Error('mongo down') as never);
    await expect(settleVoicemailAttachments(fake.prisma as never, {
      messageId: 'msg-1', conversationId: 'conv-1', senderParticipantId: 'part-1', now: NOW,
      candidates: [{ id: 'att-1', voicemailCallId: CALL_ID }],
    })).resolves.toEqual({ admittedCallId: null, demoted: ['att-1'] });
  });

  it('n’admet qu’une messagerie par message, la première', async () => {
    const { verdict } = await settle({
      pieces: [{ id: 'att-1', voicemailCallId: CALL_ID }, { id: 'att-2', voicemailCallId: CALL_ID }, { id: 'att-3', voicemailCallId: null }],
    });
    expect(verdict).toEqual({ admittedCallId: CALL_ID, demoted: ['att-2', 'att-3'] });
  });

  it('garde la messagerie quand la liaison du MÊME message est rejouée, et la (re)promeut', async () => {
    const { verdict, updateMany, claim } = await settle({ call: missedCall({ voicemailMessageId: 'msg-1' }), claimed: 0 });
    expect(verdict).toEqual({ admittedCallId: CALL_ID, demoted: [] });
    // La promotion sur le rejeu n'est pas un gaspillage : c'est elle qui répare
    // une promotion perdue au premier passage (#21241).
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'att-1', messageId: 'msg-1' },
      data: { audioKind: 'voicemail', voicemailCallId: CALL_ID },
    });
    expect(claim).not.toHaveBeenCalled();
  });

  // L'ORDRE est désormais celui dans lequel les candidates ARRIVENT, et c'est
  // `neutralizeVoicemailCandidates` qui le fixe par `MESSAGE_ATTACHMENT_ORDER`
  // (témoin chez elle, `voicemailNeutralBeforeLink-21241.test.ts`). Ici, le
  // jugement élit la PREMIÈRE de la liste qu'on lui remet.
  it('élit la PREMIÈRE candidate qu’on lui remet, et laisse les autres en vocal', async () => {
    const { verdict } = await settle({
      pieces: [{ id: 'att-9', voicemailCallId: CALL_ID }, { id: 'att-1', voicemailCallId: CALL_ID }],
    });
    expect(verdict).toEqual({ admittedCallId: CALL_ID, demoted: ['att-1'] });
  });

  it('laisse la messagerie en vocal quand un envoi concurrent a déjà réservé l’appel', async () => {
    const { verdict, updateMany } = await settle({ claimed: 0 });
    expect(verdict).toEqual({ admittedCallId: null, demoted: ['att-1'] });
    expect(updateMany).not.toHaveBeenCalled();
  });
});

