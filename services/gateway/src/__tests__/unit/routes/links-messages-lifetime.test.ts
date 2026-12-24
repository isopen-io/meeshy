/**
 * `POST /links/:identifier/messages` — le message d'un invité vit aussi la durée
 * réglée pour la conversation (#26334), et chaque charge le dit : la réponse, les
 * deux événements vivants et la file hors ligne. Sans elle, un appareil hors
 * réseau garderait le message au-delà de son échéance.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger', () => require('./links-messages.harness').loggerModule());
jest.mock('../../../utils/session-token', () => require('./links-messages.harness').sessionTokenModule());
jest.mock('../../../services/TrackingLinkService', () => require('./links-messages.harness').trackingLinkServiceModule());
jest.mock('../../../middleware/auth', () => require('./links-messages.harness').authModule());
jest.mock('@meeshy/shared/types/api-schemas', () => require('./links-messages.harness').apiSchemasModule());
jest.mock('../../../services/ConversationStatsService', () => require('./links-messages.harness').conversationStatsModule());
jest.mock('../../../routes/links/types', () =>
  require('./links-messages.harness').linkTypesModule(jest.requireActual('../../../routes/links/types') as Record<string, unknown>)
);

import { ANON_HEADERS, buildApp, makePrisma, makeSocketIOHandler, mockMessage, MSHY_ID, VALID_BODY } from './links-messages.harness';

const ONE_HOUR = 3600;

const sentIn = async (conversation: { readonly messageLifetimeSeconds: number | null }) => {
  const prisma = makePrisma();
  const settings = await prisma.conversation.findUnique();
  prisma.conversation.findUnique = jest.fn<any>().mockResolvedValue({ ...settings, ...conversation });
  prisma.message.create = jest.fn<any>(async ({ data }: { data: Record<string, unknown> }) => ({ ...mockMessage, ...data }));
  const handler = makeSocketIOHandler(true);
  const app = await buildApp({ prisma, socketIOHandler: handler });
  const response = await app.inject({ method: 'POST', url: `/links/${MSHY_ID}/messages`, headers: ANON_HEADERS, payload: VALID_BODY });
  await app.close();
  expect(response.statusCode).toBe(201);
  const emitted = (event: string) => (handler.emit as jest.Mock<any>).mock.calls.find(([name]) => name === event)?.[1] as any;
  const queued = (handler.enqueueOfflineLinkMessage as jest.Mock<any>).mock.calls[0]?.[0] as any;
  const stored = (prisma.message.create as jest.Mock<any>).mock.calls[0]?.[0] as any;
  return {
    stored: stored.data,
    charges: { réponse: response.json().data.message, 'message:new': emitted('message:new'), 'link:message:new': emitted('link:message:new').message, file: queued.payload.message },
  };
};
const deadlines = (charges: Record<string, any>) => Object.entries(charges).map(([charge, message]) =>
  [charge, message.lifetimeSeconds, message.lifetimeEndsAt && new Date(message.lifetimeEndsAt).getTime()]);

describe('le message d’un invité et la durée de vie de la conversation (#26334)', () => {
  it('chaque charge porte la durée et l’échéance gravées avec lui', async () => {
    const { stored, charges } = await sentIn({ messageLifetimeSeconds: ONE_HOUR });
    expect(stored).toMatchObject({ lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: expect.any(Date) });
    expect(deadlines(charges)).toEqual(Object.keys(charges).map((charge) => [charge, ONE_HOUR, stored.lifetimeEndsAt.getTime()]));
    expect(JSON.stringify(charges)).not.toContain('lifetimeStartedAt');
  });

  it('sans réglage, aucune n’en parle', async () => {
    const { charges } = await sentIn({ messageLifetimeSeconds: null });
    expect(deadlines(charges).map(([, seconds, endsAt]) => [seconds ?? null, endsAt ?? null])).toEqual(Object.keys(charges).map(() => [null, null]));
  });
});
