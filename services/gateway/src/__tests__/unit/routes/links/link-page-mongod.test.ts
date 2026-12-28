/**
 * Les deux pages d'un lien de partage, sur un MongoDB RÉEL et par la vraie porte d'authentification :
 * `GET /links/:identifier` et `GET /links/:identifier/messages`. Seul ce qui sort du sérialiseur est jugé.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { EncryptionService } from '../../../../services/EncryptionService';
import { EncryptionHelper } from '../../../../services/message-translation/EncryptionHelper';
import { registerMessagesRetrievalRoutes } from '../../../../routes/links/messages-retrieval';
import { registerRetrievalRoutes } from '../../../../routes/links/retrieval';
import { signSessionToken } from '../../../../services/auth/session-jwt';
import { hashSessionToken } from '../../../../utils/session-token';

jest.setTimeout(120_000);

const savedMasterKey = process.env.ENCRYPTION_MASTER_KEY;
process.env.ENCRYPTION_MASTER_KEY = Buffer.alloc(32, 17).toString('base64');

const CONVERSATION = 'c'.repeat(24);
const LINK = 'd'.repeat(24);
const LINK_KEY = 'mshy_page';
const AUTHOR = 'a1'.repeat(12);
const AUTHOR_USER = 'a2'.repeat(12);
const STRANGER = 'a3'.repeat(12);
const STRANGER_SESSION = 'a4'.repeat(12);
const GUEST = 'b1'.repeat(12);
const GUEST_TOKEN = 'jeton-de-l-invite';
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);

type Served = Record<string, unknown> & { readonly id: string };
type Door = 'fiche' | 'messages';
const DOORS: readonly Door[] = ['fiche', 'messages'];

describeWithMongod('les deux pages d’un lien de partage, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('link_page'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    await registerRetrievalRoutes(app);
    await registerMessagesRetrievalRoutes(app);
    await app.ready();

    const account = (id: string, username: string) => ({ id, username, email: `${username}@example.com`, password: 'x', firstName: 'A', lastName: 'B' });
    await prisma.user.createMany({ data: [account(AUTHOR_USER, 'auteur'), account(STRANGER, 'passante')] });
    await prisma.userSession.create({ data: { id: STRANGER_SESSION, userId: STRANGER, sessionToken: 'empreinte', expiresAt: ago(-600) } });
    await prisma.conversation.create({ data: { id: CONVERSATION, identifier: 'salon', type: 'group', title: 'Salon' } });
    await prisma.conversationShareLink.create({ data: { id: LINK, linkId: LINK_KEY, identifier: 'salon-lien', conversationId: CONVERSATION, createdBy: AUTHOR_USER } });
    await prisma.participant.create({ data: { id: AUTHOR, conversationId: CONVERSATION, type: 'user', userId: AUTHOR_USER, displayName: 'Auteur', permissions: {} } });
    await prisma.participant.create({
      data: {
        id: GUEST, conversationId: CONVERSATION, type: 'anonymous', displayName: 'Invité', permissions: {}, shareLinkId: LINK, joinedAt: ago(600),
        sessionTokenHash: hashSessionToken(GUEST_TOKEN),
        anonymousSession: {
          shareLinkId: LINK,
          session: { sessionTokenHash: hashSessionToken(GUEST_TOKEN), connectedAt: ago(600) },
          profile: { firstName: 'In', lastName: 'Vité', username: 'invite' },
        },
      },
    });
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
    if (savedMasterKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = savedMasterKey;
  });

  beforeEach(async () => {
    await prisma.messageStatusEntry.deleteMany({});
    await prisma.message.updateMany({ data: { replyToId: null } });
    await prisma.message.deleteMany({});
  });

  type NewMessage = Omit<Parameters<typeof prisma.message.create>[0]['data'], 'conversationId' | 'senderId' | 'conversation' | 'sender' | 'content'>;
  const post = async (content: string, more: NewMessage = {}): Promise<string> => {
    const { id } = await prisma.message.create({ data: { conversationId: CONVERSATION, senderId: AUTHOR, content, deletedAt: null, createdAt: ago(300), ...more } as never });
    return id;
  };
  const fuseFor = (messageId: string, participantId: string, ephemeralExpiresAt: Date) =>
    prisma.messageStatusEntry.create({ data: { messageId, participantId, conversationId: CONVERSATION, receivedAt: ago(299), ephemeralExpiresAt } });

  const read = async (door: Door, headers: Record<string, string>) => {
    const reply = await app.inject({ method: 'GET', url: door === 'fiche' ? `/links/${LINK_KEY}` : `/links/${LINK_KEY}/messages`, headers });
    expect(reply.statusCode).toBe(200);
    const data = reply.json().data as { readonly messages: readonly Served[]; readonly currentUser?: { readonly id: string } };
    return { body: reply.body, data, byId: new Map(data.messages.map((message) => [message.id, message])) };
  };
  const asGuest = { 'x-session-token': GUEST_TOKEN };

  it('l’invité y est nommé par sa participation, et son jeton de session ne sort pas', async () => {
    const { body, data } = await read('fiche', asGuest);

    expect(data.currentUser?.id).toBe(GUEST);
    expect(body).not.toContain(GUEST_TOKEN);
  });

  it('un éphémère dont le délai de l’invité est écoulé ne lui est plus servi, et celui qui vient de l’être sort vide', async () => {
    const burnt = await post('éphémère brûlé', { ephemeralDuration: 30, expiresAt: ago(-60) });
    const smoking = await post('éphémère tout juste échu', { ephemeralDuration: 30, expiresAt: ago(-60) });
    const waiting = await post('éphémère non reçu', { ephemeralDuration: 30, expiresAt: ago(-60) });
    await fuseFor(burnt, GUEST, ago(120));
    await fuseFor(smoking, GUEST, ago(10));

    const { byId } = await read('messages', asGuest);

    expect(byId.has(burnt)).toBe(false);
    expect(byId.get(smoking)).toMatchObject({ content: '', translations: [] });
    expect(byId.get(waiting)).toMatchObject({ content: 'éphémère non reçu' });
  });

  const FRENCH = { fr: { text: 'traduit', translationModel: 'basic', createdAt: ago(299) } };
  const asStranger = { authorization: `Bearer ${signSessionToken({ user: { id: STRANGER, username: 'passante', role: 'USER' }, sessionId: STRANGER_SESSION, secret: String(process.env.JWT_SECRET) })}` };

  it.each([
    ['à vue unique', { isViewOnce: true, effectFlags: 4 }, { isViewOnce: true }],
    ['à vue unique, dit par ses seuls effets', { effectFlags: 4 }, { effectFlags: 4 }],
    ['flouté', { isBlurred: true }, { isBlurred: true }],
    ['éphémère', { ephemeralDuration: 30, effectFlags: 1, expiresAt: ago(-60) }, { effectFlags: 1, expiresAt: null }],
    ['éphémère après lecture', { effectFlags: 9, expiresAt: ago(-60) }, { effectFlags: 9, expiresAt: null }],
  ] as const)('un message %s part sans son texte vers un compte qui ne participe pas, sa bulle et ses marques restent', async (_name, protection, marks) => {
    const guarded = await post('texte protégé', { ...protection, translations: FRENCH } as NewMessage);

    const { body, byId } = await read('fiche', asStranger);

    expect(byId.get(guarded)).toMatchObject({ content: '', translations: [], sender: { username: 'auteur' }, ...marks });
    expect(body).not.toContain('texte protégé');
    expect(body).not.toContain('traduit');
  });

  it.each(DOORS)('la page « %s » donne à l’invité, qui participe, le texte d’un message à vue unique ou flouté, avec sa marque', async (door) => {
    const once = await post('vue unique', { isViewOnce: true, effectFlags: 4 });
    const blurred = await post('flouté', { isBlurred: true });

    const { byId } = await read(door, asGuest);

    expect(byId.get(once)).toMatchObject({ content: 'vue unique', isViewOnce: true });
    expect(byId.get(blurred)).toMatchObject({ content: 'flouté', isBlurred: true });
  });

  it.each(DOORS)('la page « %s » retire à l’invité l’éphémère échu pour lui et la réponse qui le cite', async (door) => {
    const burnt = await post('éphémère brûlé', { ephemeralDuration: 30, effectFlags: 1, expiresAt: ago(-60) });
    const answer = await post('réponse à l’éphémère', { replyToId: burnt });
    await fuseFor(burnt, GUEST, ago(120));

    const { byId, body } = await read(door, asGuest);

    expect([byId.has(burnt), byId.has(answer)]).toEqual([false, false]);
    expect(body).not.toContain('éphémère brûlé');
  });

  /** Un message et sa traduction, scellés comme la passerelle les range. */
  const postSealed = async (plaintext: string, french: string) => {
    const service = new EncryptionService(prisma);
    const serverEncryptionKeyId = await service.activationKeyId(CONVERSATION, null);
    await prisma.conversation.update({ where: { id: CONVERSATION }, data: { serverEncryptionKeyId, encryptionMode: 'server' } });
    const sealed = await service.sealAtRest({ plaintext, conversationId: CONVERSATION, preferredKeyId: serverEncryptionKeyId });
    const { encryptedContent: text, ...envelope } = await new EncryptionHelper(prisma).encryptTranslation(french, CONVERSATION);
    const id = await post('', {
      isEncrypted: true, encryptionMode: 'server', encryptedContent: sealed.ciphertext,
      encryptionMetadata: { mode: 'server', ...sealed.metadata, canTranslate: true },
      translations: { fr: { text, ...envelope, translationModel: 'basic', createdAt: ago(299) } },
    } as unknown as NewMessage);
    return { id, ciphertexts: [sealed.ciphertext, text] };
  };

  it.each(DOORS)('la page « %s » rend lisible un message scellé sur le serveur, sans son chiffré', async (door) => {
    const kept = await postSealed('the badge is 4471', 'le badge est 4471');

    const { body, byId } = await read(door, asGuest);

    expect(byId.get(kept.id)).toMatchObject({
      content: 'the badge is 4471', translations: [expect.objectContaining({ translatedContent: 'le badge est 4471' })],
    });
    for (const ciphertext of kept.ciphertexts) expect(body).not.toContain(ciphertext);
  });

  it.each([
    ['qui ne participe pas', null],
    ['que la conversation a exclu', { isActive: true, bannedAt: ago(60) }],
  ] as const)('un message scellé sur le serveur ne s’ouvre pas pour un compte %s : sa bulle reste', async (_who, row) => {
    if (row) {
      await prisma.participant.create({
        data: { conversationId: CONVERSATION, type: 'user', userId: STRANGER, displayName: 'Passante', permissions: {}, ...row },
      });
    }
    const kept = await postSealed('the badge is 4471', 'le badge est 4471');

    const { body, byId } = await read('fiche', asStranger).finally(() => prisma.participant.deleteMany({ where: { userId: STRANGER } }));

    expect(byId.get(kept.id)).toMatchObject({ content: '', translations: [], sender: { username: 'auteur' } });
    expect(body).not.toContain('4471');
    for (const ciphertext of kept.ciphertexts) expect(body).not.toContain(ciphertext);
  });

  it('un message ordinaire garde sur la fiche les champs et les valeurs d’avant ; seules les marques s’ajoutent', async () => {
    const plain = await post('bonjour', { translations: FRENCH } as NewMessage);

    const { byId, data } = await read('fiche', asStranger);
    const { id, content, originalLanguage, messageType, createdAt, sender, translations, ...added } = byId.get(plain) as Served;

    expect({ id, content, originalLanguage, messageType, createdAt, sender }).toEqual({
      id: plain, content: 'bonjour', originalLanguage: 'fr', messageType: 'text', createdAt: expect.any(String),
      sender: expect.objectContaining({ id: AUTHOR_USER, username: 'auteur', isMeeshyer: true }),
    });
    expect(translations).toEqual([expect.objectContaining({ targetLanguage: 'fr', translatedContent: 'traduit' })]);
    expect(added).toEqual({ isViewOnce: false, maxViewOnceCount: null, viewOnceCount: 0, isBlurred: false, effectFlags: 0, expiresAt: null });
    expect(data).toMatchObject({ stats: { totalMessages: 1, hasMore: false } });
  });
});
