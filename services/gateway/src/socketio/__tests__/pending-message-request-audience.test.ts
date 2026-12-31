/**
 * #14487 — un membre dont la demande n'est pas acceptée ne reçoit RIEN : ni
 * `message:new` (room ni personnelle), ni entrée de file hors ligne, ni cible
 * signée par lecteur, et il ne rejoint pas la room à la connexion.
 *
 * « En attente » = `NOT_YET_ACCEPTED` : `messageRequestAt` OU
 * `messageRequestFromId`. Une réponse de groupe efface la date mais garde la
 * provenance : la retenue doit donc persister sur la seule provenance.
 *
 * @jest-environment node
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import { pendingRequestUserIds } from '../../services/messaging/pendingMessageRequests';
import { fetchParticipantSuperset } from '../participant-superset';
import { joinUserConversations } from '../handlers/join-user-conversations';
import { enqueueForOfflineParticipants } from '../offlineParticipantQueue';
import { protectionOfFullMessageRow, readerSignedTargets } from '../readerSignedDelivery';
import { readSigningKeys, readerFileUrlSigner } from '../../services/attachments/readerFileSignature';
import { broadcastLinkMessage } from '../broadcastLinkMessage';
import { messagingWorld } from '../../__tests__/helpers/messaging-circle-world';

const REQUESTED_AT = new Date('2026-11-01T08:00:00.000Z');
const SENDER = 'user-sender';

describe('pendingRequestUserIds — la définition de « en attente »', () => {
  it('retient la provenance seule, après une réponse de groupe', () => {
    expect(
      pendingRequestUserIds([
        { userId: 'user-answered', messageRequestAt: null, messageRequestFromId: SENDER } as never,
        { userId: 'user-accepted', messageRequestAt: null, messageRequestFromId: null } as never,
      ]),
    ).toEqual(new Set(['user-answered']));
  });

  it('retient la date seule, et ignore une ligne sans colonne de demande', () => {
    expect(
      pendingRequestUserIds([
        { userId: 'user-dated', messageRequestAt: REQUESTED_AT },
        { userId: 'user-legacy' } as never,
      ]),
    ).toEqual(new Set(['user-dated']));
  });
});

describe('fetchParticipantSuperset — le superset partagé exclut les en attente', () => {
  it('ne rend ni le membre daté, ni le membre répondu mais non accepté', async () => {
    const world = messagingWorld({
      participants: [
        { id: 'p-sender', conversationId: 'conv-1', userId: SENDER, isActive: true, joinedAt: new Date(), historyVisibleFrom: null, user: {} },
        { id: 'p-dated', conversationId: 'conv-1', userId: 'user-dated', isActive: true, joinedAt: new Date(), historyVisibleFrom: null, messageRequestAt: REQUESTED_AT, messageRequestFromId: SENDER, user: {} },
        { id: 'p-answered', conversationId: 'conv-1', userId: 'user-answered', isActive: true, joinedAt: new Date(), historyVisibleFrom: null, messageRequestAt: null, messageRequestFromId: SENDER, user: {} },
        { id: 'p-ok', conversationId: 'conv-1', userId: 'user-ok', isActive: true, joinedAt: new Date(), historyVisibleFrom: null, messageRequestAt: null, messageRequestFromId: null, user: {} },
      ],
    });

    const superset = await fetchParticipantSuperset(world.prisma as never, 'conv-1', 'socket');

    expect(superset?.map((row) => row.userId).sort()).toEqual([SENDER, 'user-ok'].sort());
  });
});

describe('joinUserConversations — pas de room pour un membre en attente', () => {
  it('ne rejoint que la conversation acceptée, pas celle en demande datée', async () => {
    const world = messagingWorld({
      participants: [
        { id: 'p-pending', conversationId: 'conv-pending', userId: 'user-pending', isActive: true, messageRequestAt: REQUESTED_AT, messageRequestFromId: SENDER },
        { id: 'p-ok', conversationId: 'conv-ok', userId: 'user-pending', isActive: true, messageRequestAt: null, messageRequestFromId: null },
      ],
    });
    const join = jest.fn(async () => undefined);

    await joinUserConversations(world.prisma as never, { join } as never, 'user-pending', false);

    expect(join.mock.calls.map(([room]) => room)).toEqual([ROOMS.conversation('conv-ok')]);
  });

  it('ne rejoint pas non plus un invité dont la provenance seule subsiste', async () => {
    const world = messagingWorld({
      participants: [
        { id: 'guest-1', conversationId: 'conv-pending', userId: null, isActive: true, messageRequestAt: null, messageRequestFromId: SENDER },
      ],
    });
    const join = jest.fn(async () => undefined);

    await joinUserConversations(world.prisma as never, { join } as never, 'guest-1', true);

    expect(join).not.toHaveBeenCalled();
  });
});

describe('enqueueForOfflineParticipants — rien en file pour un membre en attente', () => {
  it('n’enfile que pour le membre accepté, sur une liste pré-chargée', async () => {
    const sink: string[] = [];
    const deps = {
      deliveryQueue: { enqueue: jest.fn(async (userId: string) => { sink.push(userId); }) } as any,
      prisma: { participant: { findMany: jest.fn(async () => { throw new Error('must not query'); }) } } as any,
      connectedUsers: new Map() as any,
    };

    await enqueueForOfflineParticipants(deps, {
      conversationId: 'conv-1',
      eventType: 'link-message',
      messageId: 'msg-1',
      payload: { message: { id: 'msg-1' } },
      actorParticipantId: 'p-sender',
      participants: [
        { id: 'p-sender', userId: SENDER },
        { id: 'p-dated', userId: 'user-dated', messageRequestAt: REQUESTED_AT, messageRequestFromId: SENDER },
        { id: 'p-answered', userId: 'user-answered', messageRequestAt: null, messageRequestFromId: SENDER },
        { id: 'p-ok', userId: 'user-ok', messageRequestAt: null, messageRequestFromId: null },
      ] as any,
    });

    expect(sink).toEqual(['user-ok']);
  });
});

describe('readerSignedTargets — aucune adresse signée pour un membre en attente', () => {
  const NOW = new Date();
  const SIGNER = readerFileUrlSigner({ keys: readSigningKeys({ ATTACHMENT_URL_SIGNING_KEY: Buffer.alloc(32, 2).toString('base64') }), now: NOW });
  const CONVERSATION = 'dddddddddddddddddddddd01';
  const PROTECTED = protectionOfFullMessageRow({ isViewOnce: true, effectFlags: MESSAGE_EFFECT_FLAGS.VIEW_ONCE });
  const attachments = [{ id: 'aaaaaaaaaaaaaaaaaaaaaaa1', fileUrl: '2026/10/68f2a81417a557e8ce4ddfc1/photo_8b1f0c1e.jpg', thumbnailUrl: null, isViewOnce: false, isBlurred: false, effectFlags: 0 }];

  type Row = { id: string; userId: string | null; isActive: boolean; bannedAt?: Date | null; shareLinkId?: string | null; conversationId: string; joinedAt: Date; messageRequestAt?: Date | null; messageRequestFromId?: string | null };

  function matches(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
    return Object.entries(where).every(([field, condition]) => {
      if (field === 'OR') return (condition as Record<string, unknown>[]).some((branch) => matches(row, branch));
      if (condition !== null && typeof condition === 'object' && 'isSet' in condition) {
        return (condition as { isSet: boolean }).isSet === (row[field] !== undefined);
      }
      return row[field] === condition;
    });
  }

  it('ne cible que le membre accepté, daté et répondu-non-accepté exclus', async () => {
    const rows: Row[] = [
      { id: 'cccccccccccccccccccccc01', userId: 'bbbbbbbbbbbbbbbbbbbbbb01', isActive: true, conversationId: CONVERSATION, joinedAt: NOW, messageRequestAt: null, messageRequestFromId: null },
      { id: 'cccccccccccccccccccccc02', userId: 'bbbbbbbbbbbbbbbbbbbbbb02', isActive: true, conversationId: CONVERSATION, joinedAt: NOW, messageRequestAt: REQUESTED_AT, messageRequestFromId: SENDER },
      { id: 'cccccccccccccccccccccc03', userId: 'bbbbbbbbbbbbbbbbbbbbbb03', isActive: true, conversationId: CONVERSATION, joinedAt: NOW, messageRequestAt: null, messageRequestFromId: SENDER },
    ];
    const prisma = {
      participant: { findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r as unknown as Record<string, unknown>, where))) },
      conversationShareLink: { findMany: jest.fn(async () => []) },
    };

    const targets = await readerSignedTargets(prisma as never, { conversationId: CONVERSATION, message: PROTECTED, attachments, signer: SIGNER, now: NOW });

    expect(targets?.targets.map((t) => t.participantId)).toEqual(['cccccccccccccccccccccc01']);
  });
});

describe('broadcastLinkMessage — la room personnelle d’un membre en attente n’est pas adressée', () => {
  it('adresse le membre accepté, pas le membre en demande de la conversation de lien', async () => {
    const world = messagingWorld({
      participants: [
        { id: 'p-sender', conversationId: 'conv-link', userId: SENDER, isActive: true },
        { id: 'p-ok', conversationId: 'conv-link', userId: 'user-ok', isActive: true, messageRequestAt: null, messageRequestFromId: null },
        { id: 'p-pending', conversationId: 'conv-link', userId: 'user-pending', isActive: true, messageRequestAt: REQUESTED_AT, messageRequestFromId: SENDER },
      ],
    });
    const to = jest.fn(() => ({ emit: jest.fn() }));

    await broadcastLinkMessage({
      manager: {
        getIO: () => ({ to }),
        enqueueOfflineLinkMessage: jest.fn(async () => undefined),
        emitUnreadCountsToRecipients: jest.fn(async () => undefined),
        autoDeliverToOnlineRecipients: jest.fn(async () => undefined),
      } as never,
      prisma: world.prisma as never,
      conversationId: 'conv-link',
      senderParticipantId: 'p-sender',
      messageId: 'msg-1',
      payload: { message: { id: 'msg-1', conversationId: 'conv-link' } } as never,
      atRest: false,
    });

    const address = to.mock.calls[0]?.[0] as string[];
    expect(address).toContain(`user:${'user-ok'}`);
    expect(address).not.toContain(`user:${'user-pending'}`);
  });
});
