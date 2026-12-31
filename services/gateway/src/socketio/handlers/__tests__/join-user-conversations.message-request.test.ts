/**
 * #14480 — à la connexion, une demande de message en attente ne joint pas
 * la room `conversation:<id>`, à tout âge (adulte comme contenue/mineure).
 *
 * Le double `participant.findMany` évalue la clause `messageRequestAt`
 * comme la base : sans clause d'exclusion, la ligne en demande est rendue
 * et la jonction a lieu — le test tombe pour la bonne raison.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { joinUserConversations } from '../join-user-conversations';

const USER_ID = '507f1f77bcf86cd799439001';
const PENDING_CONV = '507f1f77bcf86cd799439101';
const OPEN_CONV = '507f1f77bcf86cd799439102';
const LEGACY_CONV = '507f1f77bcf86cd799439103';

type Row = { conversationId: string; userId: string; isActive: boolean; messageRequestAt?: Date | null; messageRequestRisk?: number | null };

const excludesPending = (node: unknown): boolean => {
  if (Array.isArray(node)) return node.some(excludesPending);
  if (typeof node !== 'object' || node === null) return false;
  const record = node as Record<string, unknown>;
  if ('messageRequestAt' in record) {
    const value = record.messageRequestAt;
    if (value === null) return true;
    if (typeof value === 'object' && value !== null && (value as Record<string, unknown>).isSet === false) return true;
  }
  return Object.values(record).some(excludesPending);
};

function makePrisma(rows: Row[]) {
  return {
    participant: {
      findMany: jest.fn(async (args: { where?: Record<string, unknown> }) => {
        const where = args?.where ?? {};
        return rows
          .filter((row) => row.userId === where.userId)
          .filter((row) => row.isActive === true)
          .filter((row) => !excludesPending(where) || row.messageRequestAt == null)
          .map((row) => ({ conversationId: row.conversationId }));
      }),
    },
  };
}

function makeSocket() {
  return { join: jest.fn(async () => undefined) };
}

const ADULT_PENDING: Row = { conversationId: PENDING_CONV, userId: USER_ID, isActive: true, messageRequestAt: new Date('2026-11-01T08:00:00.000Z'), messageRequestRisk: 10 };
const CONTAINED_PENDING: Row = { ...ADULT_PENDING, messageRequestRisk: 80 };
const OPEN: Row = { conversationId: OPEN_CONV, userId: USER_ID, isActive: true, messageRequestAt: null };
const LEGACY: Row = { conversationId: LEGACY_CONV, userId: USER_ID, isActive: true };

describe('#14480 — joinUserConversations et les demandes en attente', () => {
  it('ne joint pas la room d’une demande adulte en attente, joint les autres', async () => {
    const socket = makeSocket();
    await joinUserConversations(makePrisma([ADULT_PENDING, OPEN]) as never, socket as never, USER_ID, false);
    expect(socket.join).toHaveBeenCalledTimes(1);
    expect(socket.join.mock.calls[0][0]).toBe(`conversation:${OPEN_CONV}`);
  });

  it('ne joint pas la room d’une demande contenue (mineur), comme une demande adulte', async () => {
    const socket = makeSocket();
    await joinUserConversations(makePrisma([CONTAINED_PENDING, OPEN]) as never, socket as never, USER_ID, false);
    expect(socket.join).toHaveBeenCalledTimes(1);
    expect(socket.join.mock.calls[0][0]).toBe(`conversation:${OPEN_CONV}`);
  });

  it('joint une ligne antérieure au champ (messageRequestAt absent = pas de demande)', async () => {
    const socket = makeSocket();
    await joinUserConversations(makePrisma([LEGACY]) as never, socket as never, USER_ID, false);
    expect(socket.join).toHaveBeenCalledWith(`conversation:${LEGACY_CONV}`);
  });
});
