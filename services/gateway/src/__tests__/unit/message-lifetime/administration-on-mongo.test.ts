/**
 * #26334, #26371 — ce que la console d'administration sert d'un message que
 * plus personne ne reçoit : routes réelles, sérialiseur réel, MongoDB réel.
 *
 * Un double rend les lignes qu'on lui donne quel que soit le `where` ; seul un
 * serveur dit si une ligne échue sort vraiment de la page.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

const cache = { get: async () => null, set: async () => undefined, del: async () => undefined };
jest.mock('../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../services/CacheStore') as object),
  getCacheStore: () => cache,
}));

import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { registerAgentConfigsRoutes } from '../../../routes/admin/agent-configs';
import { registerContentRoutes } from '../../../routes/admin/content';
import { reportRoutes } from '../../../routes/admin/reports';
import { userAdminRoutes } from '../../../routes/admin/users';
import { MessageLifetimeSweepService } from '../../../services/MessageLifetimeSweepService';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { aConversation, aMember, aMessage, anAccount, DAY, fromNow, lapsed, type World } from './mongo-world';

jest.setTimeout(120_000);

/** Une flamme jamais ouverte : le balayage l'annonce échue sans poser `deletedAt`, sa destruction reste à venir. */
const FLAME = { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL, ephemeralDuration: 86_400, expiresAt: fromNow(6 * DAY) };
const LONG = `SECRET ${'x'.repeat(300)}`;

describeWithMongod('la console d’administration devant un message que plus personne ne reçoit', () => {
  let mongo: ReplicaSet;
  let prisma: World;
  let app: FastifyInstance;
  let viewer: { id: string; role: string };

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('lifetime_administration'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', (async (request: FastifyRequest) => {
      (request as unknown as Record<string, unknown>).authContext = {
        userId: viewer.id, type: 'user', isAuthenticated: true, isAnonymous: false, hasFullAccess: true, registeredUser: viewer,
      };
    }) as never);
    await app.register(async (scope) => { await registerContentRoutes(scope); }, { prefix: '/admin' });
    await app.register(reportRoutes, { prefix: '/admin/reports' });
    await app.register(userAdminRoutes);
    await app.register(async (scope) => {
      registerAgentConfigsRoutes(scope, { agentClient: null, broadcastInvalidation: async () => undefined, notifyAdminDashboards: () => undefined } as never);
    }, { prefix: '/admin/agent' });
    await app.ready();
  });
  beforeEach(async () => { await prisma.$runCommandRaw({ dropDatabase: 1 }); });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const read = async (url: string) => {
    const response = await app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(200);
    return { text: response.body, data: JSON.parse(response.body).data };
  };
  const sweep = () => new MessageLifetimeSweepService(prisma as never, { resolveManager: () => null }).sweep(undefined);

  const group = async () => {
    const [author, reporter, admin] = [await anAccount(prisma), await anAccount(prisma), await anAccount(prisma, { role: 'ADMIN' })];
    viewer = { id: admin.id, role: 'ADMIN' };
    const conversation = await aConversation(prisma, { messageLifetimeSeconds: 3600 });
    const sender = await aMember(prisma, conversation.id, author.id);
    await aMember(prisma, conversation.id, reporter.id);
    return { author, reporter, conversation, sender };
  };

  describe('les listes de la plateforme', () => {
    it('GET /admin/messages : ni un message échu pas encore balayé, ni une flamme échue, ni par la recherche', async () => {
      const { conversation, sender } = await group();
      await aMessage(prisma, conversation.id, sender.id, { content: 'VIVANT' });
      await aMessage(prisma, conversation.id, sender.id, { ...lapsed(), ...FLAME, content: 'SECRET-FLAMME' });
      await sweep();
      await aMessage(prisma, conversation.id, sender.id, { ...lapsed(), content: 'SECRET-ORDINAIRE' });

      const list = await read('/admin/messages');
      expect(list.text).toContain('VIVANT');
      expect(list.text).not.toContain('SECRET');
      expect((await read('/admin/messages?search=SECRET')).data).toEqual([]);
    });

    it('GET /admin/translations : ni le texte ni les traductions d’un échu', async () => {
      const { conversation, sender } = await group();
      const translations = { en: { text: 'SECRET-EN', translationModel: 'basic', createdAt: new Date().toISOString() } };
      await aMessage(prisma, conversation.id, sender.id, { content: 'VIVANT', originalLanguage: 'fr', translations: { en: { ...translations.en, text: 'ALIVE' } } });
      await aMessage(prisma, conversation.id, sender.id, { ...lapsed(), content: 'SECRET-FR', originalLanguage: 'fr', translations });

      const list = await read('/admin/translations');
      expect(list.text).toContain('ALIVE');
      expect(list.text).not.toContain('SECRET');
    });

    it('GET /admin/agent/configs/:id/messages : ni un échu, ni un message retiré', async () => {
      const { conversation, sender } = await group();
      await prisma.agentConfig.create({ data: { conversationId: conversation.id, enabled: true, configuredBy: viewer.id } as never });
      await aMessage(prisma, conversation.id, sender.id, { messageSource: 'agent', content: 'VIVANT' });
      await aMessage(prisma, conversation.id, sender.id, { ...lapsed(), messageSource: 'agent', content: 'SECRET-ECHU' });
      await aMessage(prisma, conversation.id, sender.id, { messageSource: 'agent', content: 'SECRET-RETIRE', deletedAt: new Date() });

      const list = await read(`/admin/agent/configs/${conversation.id}/messages`);
      expect(list.data).toHaveLength(1);
      expect(list.text).not.toContain('SECRET');
    });

    it('GET /admin/users/:id/media : la pièce d’un échu ou d’un retiré reste listée, sans son nom ni ses adresses', async () => {
      const { author, conversation, sender } = await group();
      const attach = async (name: string, over: Record<string, unknown>) => {
        const message = await aMessage(prisma, conversation.id, sender.id, over);
        await prisma.messageAttachment.create({
          data: {
            messageId: message.id, uploadedBy: author.id, fileName: name, originalName: `${name}.jpg`, mimeType: 'image/jpeg', fileSize: 10,
            filePath: `2026/${name}.jpg`, fileUrl: `/f/${name}.jpg`, thumbnailUrl: `/t/${name}.jpg`,
          } as never,
        });
      };
      await attach('vivante', {});
      await attach('SECRET-echue', lapsed());
      await attach('SECRET-retiree', { deletedAt: new Date() });

      const list = await read(`/admin/users/${author.id}/media`);
      expect(list.data).toHaveLength(3);
      expect(list.data.map((media: { isProtected: boolean }) => media.isProtected).sort()).toEqual([false, true, true]);
      expect(list.text).toContain('vivante.jpg');
      expect(list.text).not.toContain('SECRET');
    });
  });

  /** Les deux portes qui montrent un message SIGNALÉ, sous le même rang. */
  const reported = async (message: Record<string, unknown>, status: string, afterwards: () => Promise<unknown> = async () => undefined) => {
    const { author, reporter, conversation, sender } = await group();
    const row = await aMessage(prisma, conversation.id, sender.id, message);
    await prisma.report.create({ data: { reportedType: 'message', reportedEntityId: row.id, reportType: 'harassment', reporterId: reporter.id, status } as never });
    await afterwards();
    viewer = { ...viewer, role: 'MODERATOR' };
    const queue = await read('/admin/reports');
    const dossier = await read(`/admin/users/${author.id}/reported-messages`);
    return {
      queue: queue.data.reports[0].reportedEntity.excerpt as string | null,
      dossier: dossier.data[0].message.content as string | null,
      row: dossier.data[0].message as Record<string, unknown>,
    };
  };

  describe('un message signalé', () => {
    const EXCERPT = `${LONG.slice(0, 120)}…`;

    it('encore servi : l’extrait dans la file, le texte dans le dossier du compte', async () => {
      expect(await reported({ content: LONG }, 'resolved')).toMatchObject({ queue: EXCERPT, dossier: LONG });
    });

    it.each(['pending', 'under_review'])('échu puis balayé, signalement %s : le même extrait par les deux portes', async (status) => {
      expect(await reported({ ...lapsed(), content: LONG }, status, sweep)).toMatchObject({ queue: EXCERPT, dossier: EXCERPT });
    });

    it('échu et pas encore balayé, signalement ouvert : le même extrait', async () => {
      expect(await reported({ ...lapsed(), content: LONG }, 'pending')).toMatchObject({ queue: EXCERPT, dossier: EXCERPT });
    });

    it.each([['balayé', sweep], ['pas encore balayé', undefined]])('échu et %s, signalement clos : plus rien', async (_name, afterwards) => {
      expect(await reported({ ...lapsed(), content: LONG }, 'resolved', afterwards)).toMatchObject({ queue: null, dossier: null });
    });

    it('retiré par son auteur : plus rien, même signalement ouvert', async () => {
      expect(await reported({ content: LONG, deletedAt: new Date() }, 'pending')).toMatchObject({ queue: null, dossier: null });
    });

    it('retiré par son auteur AVANT son échéance : le balayage n’en refait pas un message lisible', async () => {
      const outcome = await reported({ ...lapsed(), content: LONG, deletedAt: fromNow(-150 * 60_000) }, 'pending', sweep);
      expect(outcome).toMatchObject({ queue: null, dossier: null });
    });

    it.each([
      ['à vue unique', { isViewOnce: true }],
      ['flouté', { isBlurred: true }],
      ['chiffré', { isEncrypted: true }],
      ['éphémère consommé', { expiresAt: fromNow(-DAY) }],
    ])('%s : jamais son texte', async (_name, protection) => {
      expect(await reported({ ...protection, content: LONG }, 'pending')).toMatchObject({ queue: null, dossier: null });
    });

    it('le dossier ne sert pas les colonnes qui ont servi à décider', async () => {
      const { row } = await reported({ ...lapsed(), content: LONG }, 'pending', sweep);
      expect(Object.keys(row).sort()).toEqual(['content', 'conversationId', 'createdAt', 'deletedAt', 'id', 'messageType']);
    });
  });
});
