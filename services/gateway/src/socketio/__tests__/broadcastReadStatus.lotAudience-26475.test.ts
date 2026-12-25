/**
 * #26475 — un lot lu dans un grand groupe n'écrit plus à tout le monde un accusé par message.
 *
 * L'accusé d'un message sert à son AUTEUR (ses coches) et à qui tient le fil OUVERT (la fiche « Infos du
 * message »). Le DERNIER du lot garde l'éventail entier. Une lecture tombée ne tait rien : elle rend l'éventail.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { broadcastReadStatus } from '../broadcastReadStatus';
import { SOCKET_VIEWING } from '../viewingDeviceRegistry';
import { makeChainableIO } from '../../__tests__/helpers/chainable-io';

const READ_STATUS_UPDATED = 'read-status:updated';
const CONVERSATION = '507f1f77bcf86cd799439012';
const oid = (prefix: string, n: number) => `${prefix}${String(n).padStart(24 - prefix.length, '0')}`;
const user = (n: number) => oid('a', n);
const participation = (n: number) => oid('b', n);
const message = (n: number) => oid('c', n);
const room = (key: string) => `user:${key}`;

const ACTOR = 1;
const ANNE = 2;
const BOB = 3;
const VIEWER = 4;
const GUEST_ID = oid('d', 1);

const viewing = (key: string) => ({ id: `s-${key}`, rooms: new Set([room(key)]), data: { [SOCKET_VIEWING]: [CONVERSATION] } });
const closed = (key: string) => ({ id: `s-${key}`, rooms: new Set([room(key)]), data: {} });

type World = {
  readonly members?: number;
  readonly authors?: ReadonlyMap<string, string>;
  readonly withholding?: readonly string[];
  readonly maskedBy?: ReadonlyArray<{ readonly userId: string; readonly messageId: string }>;
  readonly authorsUnreadable?: boolean;
  readonly viewersUnreadable?: boolean;
  readonly participants?: ReadonlyArray<{ readonly id: string; readonly userId: string | null }>;
};

const M1 = message(1);
const M2 = message(2);
const M3 = message(3);
const LOT = [M1, M2, M3];

function world({
  members = 60,
  authors = new Map([[M1, participation(ANNE)], [M2, participation(BOB)], [M3, participation(ANNE)]]),
  withholding = [],
  maskedBy = [],
  authorsUnreadable = false,
  viewersUnreadable = false,
  participants = Array.from({ length: members }, (_, i) => ({ id: participation(i + 1), userId: user(i + 1) })),
}: World = {}) {
  const io = makeChainableIO({ sockets: [viewing(user(VIEWER)), closed(user(5))] as never });
  if (viewersUnreadable) io._fetchSockets.mockRejectedValue(new Error('adapter down'));
  const messages = jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
    if (authorsUnreadable) throw new Error('mongo down');
    return where.id.in.flatMap((id) => (authors.has(id) ? [{ id, senderId: authors.get(id) }] : []));
  });
  const deps = {
    io,
    prisma: {
      conversationReadCursor: { findUnique: async () => ({ lastReadAt: new Date(0), lastReadMessageCreatedAt: new Date(0) }) },
      participant: { findMany: async () => participants },
      message: { findMany: messages },
      userMessageDeletion: { findMany: async () => maskedBy },
    },
    readStatusService: {
      getLatestMessageSummary: async () => ({ totalMembers: members, deliveredCount: 1, readCount: 1 }),
      measureUnreadCount: async () => ({ count: 0, complete: true }),
      getConversationReadStatuses: async (_conversationId: string, ids: string[]) =>
        new Map(ids.map((id) => [id, { totalMembers: members, receivedCount: 3, readCount: 2, readByAllAt: null }])),
    },
    privacyPreferencesService: {
      shouldShowReadReceipts: async () => true,
      readersWithholdingTrace: async (_ids: readonly string[], trace: string) => new Set(trace === 'read' ? withholding : []),
    },
  };
  const read = (messageIds: readonly string[] = LOT, type: 'read' | 'received' = 'read') =>
    broadcastReadStatus(deps as never, { conversationId: CONVERSATION, participantId: participation(ACTOR), userId: user(ACTOR), isAnonymous: false, type, messageIds });
  const sends = (messageId: string) =>
    io._sendsFor(READ_STATUS_UPDATED).filter((sent: any) => sent.payload.summary.messageId === messageId && !('unreadCount' in sent.payload));
  const roomsOf = (messageId: string) => sends(messageId).flatMap((sent: any) => sent.rooms);
  return { io, read, sends, roomsOf, messages };
}

const everyone = (count: number) => [`conversation:${CONVERSATION}`, ...Array.from({ length: count }, (_, i) => room(user(i + 1)))];
/** Une lecture a une copie à part pour les appareils du lecteur : l'éventail l'omet. */
const everyoneElse = (count: number) => everyone(count).filter((name) => name !== room(user(ACTOR)));

describe('broadcastReadStatus — à qui sert l’accusé de chaque message d’un lot (#26475)', () => {
  it('n’écrit qu’à l’auteur du message et à qui tient le fil ouvert, sauf le dernier du lot', async () => {
    const { read, roomsOf } = world();

    await read();

    expect(new Set(roomsOf(M1))).toEqual(new Set([room(user(ANNE)), room(user(VIEWER))]));
    expect(new Set(roomsOf(M2))).toEqual(new Set([room(user(BOB)), room(user(VIEWER))]));
    expect(roomsOf(M3)).toEqual(everyoneElse(60));
  });

  it('un accusé de REMISE suit la même règle', async () => {
    const { read, roomsOf } = world();

    await read(LOT, 'received');

    expect(new Set(roomsOf(M1))).toEqual(new Set([room(user(ANNE)), room(user(VIEWER))]));
    expect(roomsOf(M3)).toEqual(everyone(60));
  });

  it('les appareils du lecteur reçoivent toujours leur copie de chaque message', async () => {
    const { io, read } = world();

    await read();

    const own = io._sendsFor(READ_STATUS_UPDATED).filter((sent: any) => 'unreadCount' in sent.payload);
    expect(own.map((sent: any) => [sent.rooms, sent.payload.summary.messageId])).toEqual(LOT.map((id) => [[room(user(ACTOR))], id]));
  });

  it('atteint l’auteur invité par lien par la room de sa participation', async () => {
    const guests = [{ id: GUEST_ID, userId: null }, ...Array.from({ length: 60 }, (_, i) => ({ id: participation(i + 1), userId: user(i + 1) }))];
    const { read, roomsOf } = world({ participants: guests, authors: new Map([[M1, GUEST_ID]]) });

    await read();

    expect(new Set(roomsOf(M1))).toEqual(new Set([room(GUEST_ID), room(user(VIEWER))]));
  });

  it('n’écrit rien à l’auteur qui a quitté la conversation', async () => {
    const { read, roomsOf } = world({ authors: new Map([[M1, participation(999)]]) });

    await read();

    expect(roomsOf(M1)).toEqual([room(user(VIEWER))]);
  });

  it('un auteur qui tait ses accusés de lecture n’apprend pas qui a lu', async () => {
    const { read, roomsOf } = world({ withholding: [user(ANNE)] });

    await read();

    expect(roomsOf(M1)).toEqual([room(user(VIEWER))]);
    expect(roomsOf(M2)).toContain(room(user(BOB)));
  });

  it('un accusé de remise arrive à cet auteur sans les compteurs de lecture', async () => {
    const { read, sends } = world({ withholding: [user(ANNE)] });

    await read(LOT, 'received');

    const toAnne = sends(M1).filter((sent: any) => sent.rooms.includes(room(user(ANNE))));
    expect(toAnne).toHaveLength(1);
    expect(toAnne[0].payload.summary).not.toMatchObject({ readCount: 2 });
  });

  it('ne nomme pas un message à qui l’a masqué, même fil ouvert', async () => {
    const { read, roomsOf } = world({ maskedBy: [{ userId: user(VIEWER), messageId: M1 }] });

    await read();

    expect(roomsOf(M1)).toEqual([room(user(ANNE))]);
    expect(roomsOf(M2)).toContain(room(user(VIEWER)));
  });

  it.each([['les auteurs', { authorsUnreadable: true }], ['les fils ouverts', { viewersUnreadable: true }]] as const)(
    'une lecture tombée (%s) rend l’éventail entier à chaque message',
    async (_what, broken) => {
      const { read, roomsOf } = world(broken);

      await read();

      LOT.forEach((id) => expect(roomsOf(id)).toEqual(everyoneElse(60)));
    },
  );

  it('un petit groupe garde l’éventail, sans aucune lecture de plus', async () => {
    const { io, read, roomsOf, messages } = world({ members: 5 });

    await read();

    LOT.forEach((id) => expect(roomsOf(id)).toEqual(everyoneElse(5)));
    expect(messages).not.toHaveBeenCalled();
    expect(io._fetchSockets).not.toHaveBeenCalled();
  });
});
