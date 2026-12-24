/**
 * #26334 — un message échu n'a plus de lecteur : l'édition, la mention qu'elle
 * ajoute, le vote et la pièce enrichie qui arrivent après l'échéance se taisent,
 * en direct comme dans la file. Le site unique est `editedAudience.ts`.
 *
 * @jest-environment node
 */
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { messageReadership, messageTextReadership } from '../../../socketio/editedAudience';
import { emitAttachmentUpdated } from '../../../socketio/emitAttachmentUpdated';

const CONV = 'cccccccccccccccccccccccc';
const MSG = 'dddddddddddddddddddddddd';
const past = () => new Date(Date.now() - 1000);
const soon = () => new Date(Date.now() + 60_000);

const host = {
  id: 'p-host', userId: 'u-host', isActive: true, conversationId: CONV, role: 'creator', joinedAt: new Date(0),
  shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: { role: 'USER' },
};

const world = (readMessage: () => Promise<unknown>) => ({
  message: { findUnique: readMessage, findFirst: async () => null },
  participant: { findMany: async () => [host] },
  conversationShareLink: { findMany: async () => [] },
  userMessageDeletion: { findMany: async () => [] },
  messageStatusEntry: { findMany: async () => [] },
}) as never;

const carrying = (lifetimeEndsAt: Date | null) => world(async () => ({
  id: MSG, conversationId: CONV, senderId: 'p-host', createdAt: new Date(0), replyToId: null, lifetimeEndsAt, encryptionMode: null, conversation: { encryptionMode: null },
  isViewOnce: false, isBlurred: false, effectFlags: 0, ephemeralDuration: null, expiresAt: null, deletedAt: null,
}));

describe.each([['le texte d’une édition', messageReadership], ['le texte d’une pièce', messageTextReadership]] as const)('%s', (_name, readership) => {
  it('n’a plus de lecteur à l’échéance, et garde les siens avant', async () => {
    expect(await readership(carrying(past()), CONV, MSG)).toEqual({ kind: 'unknown' });
    expect(await readership(carrying(soon()), CONV, MSG)).toEqual({ kind: 'room' });
    expect(await readership(carrying(null), CONV, MSG)).toEqual({ kind: 'room' });
  });
});

it('une lecture ratée ne prouve pas une échéance', async () => {
  expect(await messageReadership(world(async () => { throw new Error('mongo down'); }), CONV, MSG)).toEqual({ kind: 'room' });
});

describe('la pièce enrichie', () => {
  const enrich = async (lifetimeEndsAt: Date | null) => {
    const live: string[] = [];
    const queued: string[] = [];
    const target: unknown = { to: () => target, except: () => target, emit: (event: string) => { live.push(event); } };
    await emitAttachmentUpdated({
      io: target as never,
      prisma: carrying(lifetimeEndsAt),
      deliveryQueue: { enqueue: async (userId: string) => { queued.push(userId); } } as never,
      connectedUsers: new Map() as never,
      conversationId: CONV,
      messageId: MSG,
      attachment: { id: 'a', messageId: MSG, fileUrl: 'x.m4a', mimeType: 'audio/m4a', fileSize: 1, createdAt: new Date(0), transcription: { text: 'le code est 4417' }, translations: null, isViewOnce: false, isBlurred: false, effectFlags: 0 } as never,
    });
    return { live, queued };
  };

  it('ni en direct, ni dans la file, une fois le message échu', async () => {
    expect(await enrich(past())).toEqual({ live: [], queued: [] });
    expect(await enrich(soon())).toEqual({ live: [SERVER_EVENTS.MESSAGE_ATTACHMENT_UPDATED], queued: ['u-host'] });
  });
});
