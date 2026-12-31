/**
 * #14480 — `joinUserToConversationRoom` (création, ajout, lien, débannissement)
 * ne joint pas la room d'un destinataire en demande, à tout âge.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';

const USER_ID = '507f1f77bcf86cd799439001';
const CONV_ID = '507f1f77bcf86cd799439101';

function makeManager(participantRow: Record<string, unknown> | null) {
  const socketJoin = jest.fn(async () => undefined);
  const socketsJoin = jest.fn();
  const ioIn = jest.fn(() => ({ socketsJoin }));
  const socket = { join: socketJoin };
  const manager = Object.assign(Object.create(MeeshySocketIOManager.prototype) as MeeshySocketIOManager, {
    io: { in: ioIn, sockets: { sockets: new Map([[ 's1', socket ]]) } },
    userSockets: new Map([[USER_ID, new Set(['s1'])]]),
    connectedUsers: new Map([[USER_ID, { id: USER_ID }]]),
    prisma: { participant: { findFirst: jest.fn(async () => participantRow) } },
  });
  return { manager, socketJoin, ioIn };
}

describe('#14480 — admission mi-session et demandes en attente', () => {
  it('does not join a pending (adult) recipient', async () => {
    const { manager, socketJoin, ioIn } = makeManager({ id: 'p1', messageRequestAt: new Date('2026-11-01T08:00:00.000Z'), messageRequestRisk: 10 });
    await manager.joinUserToConversationRoom(USER_ID, CONV_ID);
    expect(ioIn).not.toHaveBeenCalled();
    expect(socketJoin).not.toHaveBeenCalled();
  });

  it('does not join a contained (minor) pending recipient', async () => {
    const { manager, socketJoin, ioIn } = makeManager({ id: 'p1', messageRequestAt: new Date('2026-11-01T08:00:00.000Z'), messageRequestRisk: 80 });
    await manager.joinUserToConversationRoom(USER_ID, CONV_ID);
    expect(ioIn).not.toHaveBeenCalled();
    expect(socketJoin).not.toHaveBeenCalled();
  });

  it('joins a recipient without a pending request', async () => {
    const { manager, socketJoin } = makeManager({ id: 'p1', messageRequestAt: null });
    await manager.joinUserToConversationRoom(USER_ID, CONV_ID);
    expect(socketJoin).toHaveBeenCalledWith(`conversation:${CONV_ID}`);
  });
});
