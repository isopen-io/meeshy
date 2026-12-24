/**
 * #26334 — l'enveloppe chiffrée d'un message que sa conversation a cessé de
 * montrer : un appareil resté éteint ne la reçoit plus. Vrai relais, vrai
 * balayage, route réelle, sur un MongoDB réel.
 *
 * @jest-environment node
 */
import Fastify from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { registerE2EERoutes } from '../../../routes/e2ee';
import { createE2EEEnvelopeRelay } from '../../../services/e2ee/E2EEEnvelopeRelay';
import { MessageLifetimeSweepService } from '../../../services/MessageLifetimeSweepService';
import { aConversation, aMember, aMessage, anAccount, DAY, fromNow, HOUR, type World } from './mongo-world';

jest.setTimeout(120_000);

const TABLET = 2;
const sessionOf = (deviceId: number) => deviceId.toString(16).padStart(24, '0');

describeWithMongod('l’enveloppe chiffrée d’un message échu, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: World;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('lapsed_envelopes'));
  });
  beforeEach(async () => { await prisma.$runCommandRaw({ dropDatabase: 1 }); });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  /** Bob a un téléphone et une tablette éteinte depuis deux jours ; la conversation garde ses messages une heure. */
  const twoDevices = async () => {
    const [alice, bob] = [await anAccount(prisma), await anAccount(prisma)];
    const conversation = await aConversation(prisma, { type: 'direct', encryptionMode: 'e2ee', messageLifetimeSeconds: 3600 });
    const author = await aMember(prisma, conversation.id, alice.id);
    await aMember(prisma, conversation.id, bob.id);
    for (const deviceId of [1, TABLET]) {
      await prisma.e2EEDevice.create({
        data: {
          userId: bob.id, deviceId, registrationId: 1000 + deviceId, sessionId: sessionOf(deviceId), retiredAt: null, platform: 'ios', identityKey: 'k',
          signedPreKeyId: 1, signedPreKey: 'k', signedPreKeySignature: 's', kyberLastResortId: 1, kyberLastResort: 'k', kyberLastResortSignature: 's',
        } as never,
      });
    }
    const sealed = async (name: string, createdAt: Date) => {
      const message = await aMessage(prisma, conversation.id, author.id, {
        content: '[Encrypted]', isEncrypted: true, encryptionMode: 'e2ee', createdAt,
        lifetimeSeconds: 3600, lifetimeStartedAt: createdAt, lifetimeEndsAt: new Date(createdAt.getTime() + HOUR),
      });
      await prisma.messageEnvelope.createMany({
        data: [1, TABLET].map((deviceId) => ({
          messageId: message.id, conversationId: conversation.id, recipientUserId: bob.id, recipientDeviceId: deviceId, recipientRegistrationId: 1000 + deviceId,
          senderUserId: alice.id, senderDeviceId: 1, type: 3, body: name, createdAt,
        })),
      });
      return message;
    };
    const catchUp = async (limit = 100) => {
      const app = Fastify();
      registerE2EERoutes(app, {
        auth: async (request: Record<string, unknown>) => {
          const sessionId = sessionOf(TABLET);
          request.authContext = { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: bob.id, registeredUser: { id: bob.id, role: 'USER' }, jwtPayload: { userId: bob.id, sid: sessionId }, sessionId };
          request.user = { userId: bob.id, sid: sessionId };
        },
        relay: createE2EEEnvelopeRelay({ prisma }), directory: {}, mayReadKeysOf: async () => true, keyBudget: {},
      } as never);
      const response = await app.inject({ method: 'GET', url: `/e2ee/envelopes?limit=${limit}` });
      await app.close();
      expect(response.statusCode).toBe(200);
      const { envelopes, nextCursor } = response.json().data as { envelopes: { id: string; body: string }[]; nextCursor: string | null };
      return { bodies: envelopes.map(({ body }) => body), cursorIsLast: nextCursor === (envelopes.at(-1)?.id ?? null) };
    };
    return { sealed, catchUp };
  };

  it('n’est plus servie dès l’échéance, avant même le passage du balayage, et le suivant l’est encore', async () => {
    const { sealed, catchUp } = await twoDevices();
    await sealed('échu', fromNow(-2 * DAY));
    await sealed('vivant', fromNow(-HOUR / 2));
    expect(await catchUp()).toEqual({ bodies: ['vivant'], cursorIsLast: true });
    expect(await catchUp(1)).toEqual({ bodies: ['vivant'], cursorIsLast: true });
  });

  it('est effacée par le balayage : aucun chiffré ne survit à l’échéance', async () => {
    const { sealed, catchUp } = await twoDevices();
    const lapsed = await sealed('échu', fromNow(-2 * DAY));
    const alive = await sealed('vivant', fromNow(-HOUR / 2));
    await new MessageLifetimeSweepService(prisma, {}).sweep(undefined);
    const left = await prisma.messageEnvelope.findMany({ select: { messageId: true } });
    expect(left.map(({ messageId }) => messageId)).toEqual([alive.id, alive.id]);
    expect(left.map(({ messageId }) => messageId)).not.toContain(lapsed.id);
    expect(await catchUp()).toEqual({ bodies: ['vivant'], cursorIsLast: true });
  });
});
