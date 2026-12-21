/**
 * Mode fantôme, lot 2 (#25121) — `GET /conversations/:id/status` sert un
 * résumé par message (`deliveredCount`, `readCount`, `recipientCount`). Ce
 * résumé est calculé POUR le lecteur : qui tait une trace n'en reçoit aucun
 * compteur, et un destinataire qui ne tait que sa lecture reste compté remis.
 *
 * Vraie route, vrai service, vrai sérialiseur ; seuls la base et la porte
 * d'accès sont doublées.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify from 'fastify';

const mockResolveConversationId = jest.fn<any>();
const mockCanAccessConversation = jest.fn<any>();

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

jest.mock('../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: any[]) => mockResolveConversationId(...args),
}));

jest.mock('../../../routes/conversations/utils/access-control', () => (jest.requireActual('../../helpers/acces-conversation-double') as any)
  .doubleAccesConversation(jest.requireActual('../../../routes/conversations/utils/access-control') as Record<string, unknown>,
    (...args: any[]) => mockCanAccessConversation(...args)));

import { registerMessagesAdvancedReadRoutes } from '../../../routes/conversations/messages-advanced-reads';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';

const CONV_ID = '507f1f77bcf86cd799439611';
const MSG_ID = '507f1f77bcf86cd799439612';
const SENDER_U = '507f1f77bcf86cd799439621';
const SENDER_P = '507f1f77bcf86cd799439622';
const OPEN_U = '507f1f77bcf86cd799439631';
const OPEN_P = '507f1f77bcf86cd799439632';
const QUIET_U = '507f1f77bcf86cd799439641';
const QUIET_P = '507f1f77bcf86cd799439642';
const CREATED_AT = new Date('2026-12-01T10:00:00Z');
const READ_AT = new Date('2026-12-01T10:05:00Z');

type Party = { id: string; userId: string };
const GROUP: ReadonlyArray<Party> = [
  { id: SENDER_P, userId: SENDER_U },
  { id: OPEN_P, userId: OPEN_U },
  { id: QUIET_P, userId: QUIET_U },
];
const DIRECT: ReadonlyArray<Party> = GROUP.slice(0, 2);

const statusEntry = (party: Party) => ({
  participantId: party.id,
  deliveredAt: READ_AT,
  readAt: READ_AT,
  participant: { id: party.id, userId: party.userId, displayName: party.id, avatar: null, type: 'user', user: { username: party.id } },
});

async function fetchSummary(parties: ReadonlyArray<Party>, privacyByUser: Record<string, Record<string, boolean>>) {
  const recipients = parties.filter((p) => p.id !== SENDER_P);
  const prisma: any = {
    message: {
      findMany: jest.fn(async (args: any) =>
        args?.select?.statusEntries
          ? [{ id: MSG_ID, senderId: SENDER_P, createdAt: CREATED_AT, statusEntries: recipients.map(statusEntry) }]
          : [{ id: MSG_ID, senderId: SENDER_P, createdAt: CREATED_AT }]
      ),
    },
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue(parties.map((p) => ({ ...p }))),
    },
    conversationShareLink: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]) },
    messageStatusEntry: {
      findMany: jest.fn<any>().mockResolvedValue(
        recipients.map((p) => ({ messageId: MSG_ID, participantId: p.id, deliveredAt: READ_AT, receivedAt: READ_AT, readAt: READ_AT }))
      ),
    },
    userPreferences: {
      findMany: jest.fn<any>().mockResolvedValue(Object.entries(privacyByUser).map(([userId, privacy]) => ({ userId, privacy }))),
    },
    userPreference: { findMany: jest.fn<any>().mockResolvedValue([]) },
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const requiredAuth = async (req: any) => {
    req.authContext = { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: SENDER_U, registeredUser: { id: SENDER_U, role: 'USER' } };
  };
  registerMessagesAdvancedReadRoutes(app, prisma, requiredAuth);
  await app.ready();
  try {
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/status` });
    expect(res.statusCode).toBe(200);
    return res.json().data.statuses[0].summary;
  } finally {
    await app.close();
  }
}

describe('GET /conversations/:id/status — les compteurs sous le mode fantôme (#25121)', () => {
  beforeEach(() => {
    clearPrivacyPreferencesCache();
    mockResolveConversationId.mockResolvedValue(CONV_ID);
    mockCanAccessConversation.mockResolvedValue(true);
  });

  it('non-régression : rien de retenu, le résumé est entier', async () => {
    expect(await fetchSummary(GROUP, {})).toEqual({ deliveredCount: 2, readCount: 2, recipientCount: 2 });
  });

  it('tête-à-tête : un expéditeur qui tait ses accusés ne lit pas ceux de son pair par le compteur', async () => {
    expect(await fetchSummary(DIRECT, { [SENDER_U]: { showReadReceipts: false } })).toEqual({
      deliveredCount: 0,
      readCount: 0,
      recipientCount: 0,
    });
  });

  it('groupe : un expéditeur qui partage la remise mais tait la lecture lit la remise, pas la lecture', async () => {
    expect(
      await fetchSummary(GROUP, { [SENDER_U]: { showDeliveryReceipts: true, showReadReceipts: false } })
    ).toEqual({ deliveredCount: 2, readCount: 0, recipientCount: 2 });
  });

  it('groupe : un destinataire qui ne tait que sa lecture reste compté remis', async () => {
    expect(
      await fetchSummary(GROUP, { [QUIET_U]: { showDeliveryReceipts: true, showReadReceipts: false } })
    ).toEqual({ deliveredCount: 2, readCount: 1, recipientCount: 2 });
  });
});
