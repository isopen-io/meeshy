/**
 * #21110 — « active » et « membre », tels que les clients les LISENT, viennent de la date, sur un MongoDB réel.
 *
 * La colonne `isActive` va quitter le schéma, et les trois clients lisent encore le champ. Chaque ligne d'ici la porte
 * donc FAUSSE (l'inverse de la date) ou ABSENTE : une route qui recopie la colonne se trahit, une route qui dérive de
 * la date ne voit pas la différence. Une entrée, elle, vient d'écrire la colonne juste : la base ne peut plus mentir.
 * Le client que reçoivent les routes ment donc à sa place, et rend toujours l'inverse de la date.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { communityRoutes } from '../../../../routes/communities';
import { registerCommunityOversightRoutes } from '../../../../routes/admin/communities-oversight';
import { registerContentRoutes } from '../../../../routes/admin/content';
import { registerUserProfileReadRoutes } from '../../../../routes/admin/user-profile-reads';

jest.setTimeout(120_000);

const [OWNER, MEMBER, LEFT, STRANGER, GUEST, INVITEE, ASKER, RETRIED] = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'].map((pair) => pair.repeat(12));
const [OPEN, CLOSED] = ['c1', 'c2'].map((pair) => pair.repeat(12));
const LEFT_AT = new Date('2026-05-01T00:00:00.000Z');

type Served = Readonly<Record<string, unknown>> & { readonly isActive?: boolean };

/**
 * Le client des routes : `isActive` y dit l'inverse de la date, même sur la ligne qu'on vient d'écrire. L'entrée
 * de qui est dans `answerLostOnce` s'écrit, puis sa réponse se perd : l'acceptation d'une demande répond alors autrement.
 */
const lyingClient = (real: ReturnType<typeof realPrisma>, answerLostOnce: Set<string>) =>
  real.$extends({
    result: {
      communityMember: { isActive: { needs: { leftAt: true }, compute: ({ leftAt }) => leftAt !== null } },
      community: { isActive: { needs: { deletedAt: true }, compute: ({ deletedAt }) => deletedAt !== null } },
    },
    query: {
      communityMember: {
        async create({ args, query }) {
          const written = await query(args);
          if (answerLostOnce.delete(String(args.data.userId))) throw new Error('la réponse se perd après l’écriture');
          return written;
        },
      },
    },
  });

describeWithMongod('« actif » servi suit la date, quoi que dise la colonne', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;
  const answerLostOnce = new Set<string>();

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('served_activity'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', lyingClient(prisma, answerLostOnce) as never);
    app.decorate('authenticate', async (request: unknown) => {
      const { headers } = request as { readonly headers: Readonly<Record<string, unknown>> };
      const id = String(headers['x-account']);
      Object.assign(request as object, {
        authContext: { type: 'user', isAuthenticated: true, isAnonymous: false, userId: id, registeredUser: { id, role: headers['x-role'] ?? 'USER' } },
      });
    });
    await app.register(communityRoutes);
    await app.register(async (admin) => {
      registerCommunityOversightRoutes(admin);
      await registerContentRoutes(admin);
    }, { prefix: '/supervision' });
    await app.register(async (admin) => {
      registerUserProfileReadRoutes(admin, { userAuditService: { logAction: async () => undefined } as never });
    });
    await app.ready();
    await prisma.user.createMany({
      data: [OWNER, MEMBER, LEFT, STRANGER, GUEST, INVITEE, ASKER, RETRIED].map((id) => ({ id, username: `u${id.slice(0, 2)}`, email: `${id}@exemple.test`, password: 'x', firstName: 'A', lastName: 'B' })),
    });
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const seed = async (lying: boolean) => {
    await prisma.communityJoinRequest.deleteMany({});
    await prisma.communityMember.deleteMany({});
    await prisma.community.deleteMany({});
    await prisma.community.createMany({
      data: [
        { id: OPEN, identifier: 'mshy_ouverte', name: 'Ouverte', isPrivate: false, createdBy: OWNER },
        { id: CLOSED, identifier: 'mshy_fermee', name: 'Fermee', isPrivate: false, createdBy: OWNER, deletedAt: LEFT_AT },
      ],
    });
    await prisma.communityMember.createMany({
      data: [
        { communityId: OPEN, userId: OWNER, role: 'admin' },
        { communityId: OPEN, userId: MEMBER },
        { communityId: OPEN, userId: LEFT, leftAt: LEFT_AT },
        { communityId: CLOSED, userId: MEMBER },
      ],
    });
    await column('Community', 'deletedAt', lying);
    await column('CommunityMember', 'leftAt', lying);
  };

  /** La colonne dit l'inverse de la date, ou n'est pas là. */
  const column = (collection: string, date: string, lying: boolean) =>
    prisma.$runCommandRaw({
      update: collection,
      updates: [{
        q: {},
        u: lying ? [{ $set: { isActive: { $ne: [{ $ifNull: [`$${date}`, null] }, null] } } }] : [{ $unset: 'isActive' }],
        multi: true,
      }],
    });

  const call = async (account: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object, role = 'USER') => {
    const response = await app.inject({ method, url, headers: { 'x-account': account, 'x-role': role }, ...(payload ? { payload } : {}) });
    expect([response.statusCode, response.body]).toEqual([response.statusCode < 300 ? response.statusCode : 200, response.body]);
    return response.json().data;
  };
  const supervise = (url: string) => call(STRANGER, 'GET', url, undefined, 'ADMIN');
  const rowOf = async (userId: string, communityId = OPEN) => (await prisma.communityMember.findFirstOrThrow({ where: { userId, communityId }, select: { id: true } })).id;

  describe.each([['fausse', true], ['absente', false]] as const)('la colonne %s', (_label, lying) => {
    beforeEach(() => seed(lying));

    it('la liste, le détail, « mes communautés » et la modification servent une communauté active', async () => {
      const listed: readonly Served[] = await call(OWNER, 'GET', '/communities');
      const mine: readonly Served[] = await call(OWNER, 'GET', '/communities/mine');
      const served: readonly Served[] = [
        ...listed, ...mine,
        await call(OWNER, 'GET', `/communities/${OPEN}`),
        await call(OWNER, 'PUT', `/communities/${OPEN}`, { name: 'Ouverte encore' }),
      ];
      expect(served.map(({ id, isActive }) => ({ id, isActive }))).toEqual(Array.from({ length: 4 }, () => ({ id: OPEN, isActive: true })));
    });

    it('les membres listés, cherchés et promus sont servis actifs', async () => {
      const listed: readonly Served[] = await call(OWNER, 'GET', `/communities/${OPEN}/members`);
      const found: ReadonlyArray<{ readonly members: readonly Served[] }> = await call(OWNER, 'GET', '/communities/search?q=Ouverte');
      const promoted: Served = await call(OWNER, 'PATCH', `/communities/${OPEN}/members/${await rowOf(MEMBER)}/role`, { role: 'moderator' });

      expect(listed.map(({ isActive }) => isActive)).toEqual([true, true]);
      expect(found.flatMap(({ members }) => members.map(({ isActive }) => isActive))).toEqual([true, true]);
      expect(promoted).toMatchObject({ role: 'moderator', isActive: true });
    });

    it('une entrée, un retour, un ajout et une invitation servent un membre actif', async () => {
      const entered: Served = await call(STRANGER, 'POST', `/communities/${OPEN}/join`);
      const back: Served = await call(LEFT, 'POST', `/communities/${OPEN}/join`);
      const added: Served = await call(OWNER, 'POST', `/communities/${OPEN}/members`, { userId: GUEST });
      const invited: Served = await call(OWNER, 'POST', `/communities/${OPEN}/invite`, { userId: INVITEE });

      expect([entered, back, added, invited].map(({ isActive }) => isActive)).toEqual([true, true, true, true]);
    });

    it('une demande acceptée sert un membre actif, même quand la réponse de l’écriture se perd', async () => {
      const accept = async (userId: string, failing: boolean): Promise<Served> => {
        const { id } = await prisma.communityJoinRequest.create({ data: { communityId: OPEN, userId, via: 'self' } });
        if (failing) answerLostOnce.add(userId);
        return call(OWNER, 'POST', `/communities/${OPEN}/join-requests/${id}/accept`);
      };
      const accepted = await accept(ASKER, false);
      const acceptedDespiteFailure = await accept(RETRIED, true);

      expect([accepted, acceptedDespiteFailure].map(({ userId, isActive }) => ({ userId, isActive })))
        .toEqual([{ userId: ASKER, isActive: true }, { userId: RETRIED, isActive: true }]);
      expect(answerLostOnce.size).toBe(0);
    });

    it('la supervision dit la fermeture et le départ par la date', async () => {
      const byId = (rows: readonly Served[], key: string) => Object.fromEntries(rows.map((row) => [row[key], row.isActive]));
      const listed: readonly Served[] = await supervise('/supervision/communities');
      const fiches: readonly Served[] = [await supervise(`/supervision/communities/${OPEN}`), await supervise(`/supervision/communities/${CLOSED}`)];
      const members: ReadonlyArray<Served & { readonly user: { readonly id: string } }> = await supervise(`/supervision/communities/${OPEN}/members`);
      const [ofLeft]: ReadonlyArray<Served & { readonly membership: Served }> = await supervise(`/admin/users/${LEFT}/communities`);
      const ofMember: ReadonlyArray<Served & { readonly membership: Served }> = await supervise(`/admin/users/${MEMBER}/communities`);

      expect(byId(listed, 'id')).toEqual({ [OPEN]: true, [CLOSED]: false });
      expect(byId(fiches, 'id')).toEqual({ [OPEN]: true, [CLOSED]: false });
      expect(Object.fromEntries(members.map(({ user, isActive }) => [user.id, isActive]))).toEqual({ [OWNER]: true, [MEMBER]: true, [LEFT]: false });
      expect([ofLeft.isActive, ofLeft.membership.isActive]).toEqual([true, false]);
      expect(byId(ofMember, 'id')).toEqual({ [OPEN]: true, [CLOSED]: false });
      expect(ofMember.map(({ membership }) => membership.isActive)).toEqual([true, true]);
    });
  });
});
