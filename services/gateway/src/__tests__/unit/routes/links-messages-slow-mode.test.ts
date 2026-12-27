/**
 * Le mode lent d'une conversation vaut aussi pour qui y écrit par un lien partagé : une
 * rafale n'y passe pas, un renvoi rend son message, un envoi refusé ne coûte pas d'attente.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('../../../utils/logger', () => require('./links-messages.harness').loggerModule());
jest.mock('../../../utils/session-token', () => require('./links-messages.harness').sessionTokenModule());
jest.mock('../../../services/TrackingLinkService', () => require('./links-messages.harness').trackingLinkServiceModule());
jest.mock('../../../middleware/auth', () => require('./links-messages.harness').authModule());
jest.mock('@meeshy/shared/types/api-schemas', () => require('./links-messages.harness').apiSchemasModule());
jest.mock('../../../services/ConversationStatsService', () => require('./links-messages.harness').conversationStatsModule());

import { resetCacheStore } from '../../../services/CacheStore';
import {
  ANON_HEADERS, CONV_ID, LINK_DB_ID, MSHY_ID, PART_ID,
  buildApp, makePrisma, mockAnonParticipant, mockMessage, mockParticipantShareLink, mockShareLink,
} from './links-messages.harness';

const cid = (index: number) => `cid_550e8400-e29b-41d4-a716-44665544000${index}`;

type Row = Record<string, unknown> & { readonly createdAt: Date };
type Select = Record<string, unknown>;

const projected = (row: Record<string, unknown>, select: Select) =>
  Object.fromEntries(Object.keys(select).filter((field) => field in row).map((field) => [field, row[field]]));

/** La table des messages telle que la route s'y appuie : la clé d'envoi y est unique, la lecture honore son filtre. */
const messageTable = () => {
  const rows: Row[] = [];
  const matches = (row: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([field, wanted]) =>
      field === 'createdAt' ? row.createdAt > (wanted as { readonly gt: Date }).gt : row[field] === wanted);
  const create = jest.fn(async ({ data }: { readonly data: Record<string, unknown> }) => {
    if (rows.some((row) => row.clientMessageId === data.clientMessageId)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
    const row = { ...mockMessage, messageSource: 'user', ...data, id: `message-${rows.length + 1}`, createdAt: new Date() };
    rows.push(row);
    return row;
  });
  const findFirst = async ({ where }: { readonly where: Record<string, unknown> }) => [...rows].reverse().find((row) => matches(row, where)) ?? null;
  return { rows, create, findFirst, findUnique: async () => null, update: async () => undefined };
};

const slowGroup = async ({ participants = [mockAnonParticipant] }: { readonly participants?: ReadonlyArray<typeof mockAnonParticipant> } = {}) => {
  const message = messageTable();
  const conversation = { type: 'group', isActive: true, closedAt: null, isAnnouncementChannel: false, defaultWriteRole: 'everyone', slowModeSeconds: 60, encryptionMode: null };
  const guests = participants.values();
  const last = participants[participants.length - 1];
  const prisma = makePrisma({
    message,
    conversationShareLink: {
      findUnique: async ({ where, select }: { readonly where: { readonly id?: string }; readonly select?: { readonly conversation?: { readonly select: Select } } }) =>
        where.id === LINK_DB_ID && select?.conversation
          ? { ...mockParticipantShareLink, conversation: projected(conversation, select.conversation.select) }
          : mockShareLink,
    },
  });
  prisma.participant.findFirst = async () => guests.next().value ?? last;
  const app = await buildApp({ prisma });
  const send = (clientMessageId: string) =>
    app.inject({ method: 'POST', url: `/links/${MSHY_ID}/messages`, headers: ANON_HEADERS, payload: { content: 'Bonjour', clientMessageId } });
  return { app, send, message };
};

describe('le mode lent sur la route de lien', () => {
  beforeEach(() => resetCacheStore());
  afterEach(() => resetCacheStore());

  it('un seul message passe sur dix envoyés ensemble ; les autres apprennent combien attendre', async () => {
    const { app, send, message } = await slowGroup();

    const answers = await Promise.all(Array.from({ length: 10 }, (_, index) => send(cid(index))));
    await app.close();

    expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([201, ...Array.from({ length: 9 }, () => 429)]);
    expect(message.rows).toHaveLength(1);
    const refused = answers.find(({ statusCode }) => statusCode === 429);
    expect(refused?.json()).toMatchObject({ success: false, code: 'SLOW_MODE_ACTIVE' });
    expect(Number(refused?.headers['retry-after'])).toBeGreaterThan(50);
  });

  it('le renvoi d’un message déjà écrit rend ce message, pas une attente', async () => {
    const { app, send, message } = await slowGroup();

    const first = await send(cid(1));
    const replay = await send(cid(1));
    const another = await send(cid(2));
    await app.close();

    expect([first, replay, another].map(({ statusCode }) => statusCode)).toEqual([201, 201, 429]);
    expect(replay.json().data.messageId).toBe(first.json().data.messageId);
    expect(message.rows.map((row) => row.senderId)).toEqual([PART_ID]);
    expect(message.rows.map((row) => row.conversationId)).toEqual([CONV_ID]);
  });

  it('un envoi refusé pour une autre raison n’a rien coûté à son auteur', async () => {
    const muted = { ...mockAnonParticipant, permissions: { ...mockAnonParticipant.permissions, canSendMessages: false } };
    const { app, send } = await slowGroup({ participants: [muted, mockAnonParticipant] });

    const refused = await send(cid(1));
    const allowed = await send(cid(2));
    await app.close();

    expect([refused.statusCode, allowed.statusCode]).toEqual([403, 201]);
  });

  it('une panne d’écriture n’a rien coûté à son auteur', async () => {
    const { app, send, message } = await slowGroup();
    message.create.mockRejectedValueOnce(new Error('base injoignable'));

    const failed = await send(cid(1));
    const retried = await send(cid(2));
    await app.close();

    expect([failed.statusCode, retried.statusCode]).toEqual([500, 201]);
  });
});
