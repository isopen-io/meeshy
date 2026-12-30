/**
 * Une personne n'a qu'UNE ligne active par communauté, même quand deux portes la font entrer
 * au même instant, et son rôle vaut pour toutes les lignes qu'une course d'avant a laissées.
 * Par les routes, sur un MongoDB réel : aucun double ne départage deux écritures simultanées.
 *
 * Deux fois : avant l'index unique (communityId, userId), et une fois la migration #16696 jouée. Le code se déploie
 * avant ou après elle ; les mêmes portes rendent les mêmes réponses.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { registerMemberRoutes } from '../../../routes/communities/members';
import { registerMembershipRoutes } from '../../../routes/communities/membership';
import { applyCommunityAdmission, planCommunityAdmission } from '../../../services/conversations/communityMembershipSync';
import { playMongoshMigration } from '../../helpers/play-mongosh-migration';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';

type Base = { readonly label: string; readonly database: string; readonly uniquePair: boolean };

const BASES: readonly Base[] = [
  { label: 'avant l’index unique', database: 'community_entries', uniquePair: false },
  { label: 'avec l’index unique', database: 'community_entries_unique', uniquePair: true },
];

BASES.forEach(({ label, database, uniquePair }) => describeWithMongod(`les entrées simultanées dans une communauté, ${label}`, () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;
  let creator: string;

  const person = async (name: string) =>
    (await prisma.user.create({
      data: { username: name, firstName: 'P', lastName: 'P', displayName: name, email: `${name}@example.test`, password: 'x', referralCode: name },
    })).id;

  const community = async (slug: string) =>
    (await prisma.community.create({
      data: { identifier: `mshy_${slug}`, name: slug, isPrivate: false, createdBy: creator, members: { create: { userId: creator, role: 'admin' } } },
    })).id;

  const activeRoles = async (communityId: string, userId: string) =>
    (await prisma.communityMember.findMany({ where: { communityId, userId, isActive: true }, select: { role: true } })).map(({ role }) => role);

  const gesture = async (method: 'POST' | 'PATCH' | 'DELETE', url: string, by: string, payload?: object) =>
    app.inject({ method, url, headers: { 'x-user': by }, ...(payload ? { payload } : {}) });

  const join = (communityId: string, userId: string) => gesture('POST', `/communities/${communityId}/join`, userId);
  const invite = (communityId: string, userId: string) => gesture('POST', `/communities/${communityId}/invite`, creator, { userId });
  const add = (communityId: string, userId: string) => gesture('POST', `/communities/${communityId}/members`, creator, { userId, role: 'member' });

  const statuses = async (calls: ReadonlyArray<ReturnType<typeof gesture>>) => (await Promise.all(calls)).map(({ statusCode }) => statusCode).sort();
  const times = <T>(count: number, run: () => T) => Array.from({ length: count }, run);

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url(database));
    creator = await person('fondatrice');
    if (uniquePair) {
      await community('amorce');
      const migration = playMongoshMigration(replicaSet.url(database), '2026-12-30-community-member-unique-pair.mongodb.js', { APPLY: '1' });
      if (migration.code !== 0) throw new Error(migration.text);
    }
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', (async (request: FastifyRequest) => {
      const userId = String(request.headers['x-user']);
      Object.assign(request, { authContext: { type: 'registered', isAuthenticated: true, isAnonymous: false, hasFullAccess: true, userId, registeredUser: { id: userId, role: 'USER' } } });
    }) as never);
    await registerMembershipRoutes(app);
    await registerMemberRoutes(app);
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  it('dix « Rejoindre » ensemble font une ligne : un accepté, neuf « déjà membre »', async () => {
    const [club, ana] = [await community('rejoindre'), await person('ana')];

    expect(await statuses(times(10, () => join(club, ana)))).toEqual([200, ...times(9, () => 409)]);
    expect(await activeRoles(club, ana)).toEqual(['member']);
  });

  it('rejoindre, être invité et être ajouté au même instant ne font qu’une ligne', async () => {
    const [club, ben] = [await community('trois-portes'), await person('ben')];

    const answers = await Promise.all([join(club, ben), invite(club, ben), add(club, ben), join(club, ben), add(club, ben)]);

    expect(answers.map(({ statusCode }) => statusCode).filter((status) => status !== 200 && status !== 409)).toEqual([]);
    expect(await activeRoles(club, ben)).toEqual(['member']);
  });

  it('l’ouverture d’un salon et une adhésion simultanée ne font qu’une ligne, et le reste du lot entre', async () => {
    const [club, cleo, dan, eve] = [await community('salon'), await person('cleo'), await person('dan'), await person('eve')];
    const plan = await planCommunityAdmission(prisma, {
      communityId: club, actorId: creator, createdBy: creator, isPrivate: false, actorRole: 'admin', participantIds: [cleo, dan, eve],
    });
    if (plan.kind !== 'admitted') throw new Error('le plan devait être admis');

    expect((await join(club, dan)).statusCode).toBe(200);
    const announced: string[] = [];
    await applyCommunityAdmission(prisma, club, plan, (changes) => { announced.push(...changes.map(({ userId }) => userId)); });

    expect(announced.sort()).toEqual([cleo, eve].sort());
    expect(await Promise.all([cleo, dan, eve].map((userId) => activeRoles(club, userId)))).toEqual([['member'], ['member'], ['member']]);
  });

  it('une personne partie qui revient par deux portes retrouve sa ligne, une seule fois', async () => {
    const [club, fay] = [await community('retour'), await person('fay')];
    await join(club, fay);
    expect((await gesture('POST', `/communities/${club}/leave`, fay)).statusCode).toBe(200);

    await Promise.all([join(club, fay), join(club, fay), invite(club, fay)]);

    expect(await activeRoles(club, fay)).toEqual(['member']);
    expect(await prisma.communityMember.count({ where: { communityId: club, userId: fay } })).toBe(1);
  });

  it('dix retours ensemble ne font entrer qu’une fois : un accepté, neuf « déjà membre »', async () => {
    const [club, joy] = [await community('retours'), await person('joy')];
    await join(club, joy);
    expect((await gesture('POST', `/communities/${club}/leave`, joy)).statusCode).toBe(200);

    expect(await statuses(times(10, () => join(club, joy)))).toEqual([200, ...times(9, () => 409)]);
    expect(await activeRoles(club, joy)).toEqual(['member']);
  });

  if (!uniquePair) {
    it('changer un rôle l’écrit sur toutes les lignes actives de la personne, et sur elle seule', async () => {
      const [club, gus, hal] = [await community('roles'), await person('gus'), await person('hal')];
      await prisma.communityMember.createMany({ data: [gus, gus, hal].map((userId) => ({ communityId: club, userId, role: 'moderator' })) });
      const line = await prisma.communityMember.findFirstOrThrow({ where: { communityId: club, userId: gus } });

      const response = await gesture('PATCH', `/communities/${club}/members/${line.id}/role`, creator, { role: 'member' });

      expect(response.statusCode).toBe(200);
      expect(response.json().data).toMatchObject({ id: line.id, role: 'member', user: { username: 'gus' } });
      expect(await activeRoles(club, gus)).toEqual(['member', 'member']);
      expect(await activeRoles(club, hal)).toEqual(['moderator']);
    });

    it('une ligne d’avant, partie, ne masque pas la ligne active : « déjà membre », rien ne se réactive', async () => {
      const [club, ida] = [await community('ancienne'), await person('ida')];
      await prisma.communityMember.create({ data: { communityId: club, userId: ida, role: 'member', isActive: false, leftAt: new Date() } });
      await prisma.communityMember.create({ data: { communityId: club, userId: ida, role: 'member' } });

      expect(await statuses([join(club, ida)])).toEqual([409]);
      expect(await activeRoles(club, ida)).toEqual(['member']);
    });
  }

  if (uniquePair) {
    it('la base refuse une seconde ligne pour la même paire, sous n’importe quel identifiant', async () => {
      const [club, gus] = [await community('doublon'), await person('gus')];
      await join(club, gus);

      await expect(prisma.communityMember.create({ data: { communityId: club, userId: gus, role: 'member' } })).rejects.toMatchObject({ code: 'P2002' });
      expect(await activeRoles(club, gus)).toEqual(['member']);
    });

    it('une ligne d’AVANT, sous un identifiant quelconque, se réactive au lieu d’en appeler une seconde', async () => {
      const [club, ida] = [await community('ancienne'), await person('ida')];
      const old = await prisma.communityMember.create({ data: { communityId: club, userId: ida, role: 'member', isActive: false, leftAt: new Date() } });

      expect(await statuses(times(5, () => join(club, ida)))).toEqual([200, ...times(4, () => 409)]);
      expect(await prisma.communityMember.findMany({ where: { communityId: club, userId: ida }, select: { id: true, isActive: true } })).toEqual([{ id: old.id, isActive: true }]);
    });
  }
}));
