/**
 * #16696 — la migration d'unicité d'une adhésion, jouée sur un MongoDB réel : à blanc, appliquée, rejouée, et devant
 * des rangs qui diffèrent. La base simulée du témoin voisin ne dit ni ce que vaut un filtre sur une date ou sur un
 * champ absent, ni qu'un index unique et un index simple de même clé cohabitent le temps du remplacement.
 *
 * @jest-environment node
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { playMongoshMigration } from '../../helpers/play-mongosh-migration';

const MIGRATION = '2026-12-30-community-member-unique-pair.mongodb.js';
const SCRIPT = path.resolve(__dirname, '../../../../../../packages/shared/prisma/migrations', MIGRATION);
const MONGOSH = spawnSync('mongosh', ['--version']).status === 0;
const LOOKUP_INDEXES = 'CommunityMember_communityId_userId_idx';
const CLUB = '64b000000000000000000001';
const [ANA, BEN, CLEO] = ['64b0000000000000000000a1', '64b0000000000000000000a2', '64b0000000000000000000a3'] as const;
const JANUARY = new Date('2026-01-01T00:00:00.000Z');
const FEBRUARY = new Date('2026-02-01T00:00:00.000Z');
const MAY = new Date('2026-05-01T00:00:00.000Z');

describeWithMongod('la migration d’unicité d’une adhésion, sur un MongoDB réel', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let url: string;

  const line = (userId: string, data: { readonly role?: string; readonly joinedAt?: Date; readonly isActive?: boolean; readonly leftAt?: Date } = {}) =>
    prisma.communityMember.create({ data: { communityId: CLUB, userId, joinedAt: JANUARY, ...data } });
  const lines = async (userId: string) =>
    (await prisma.communityMember.findMany({ where: { communityId: CLUB, userId }, orderBy: { id: 'asc' } })).map(({ id }) => id);
  const indexes = async () => {
    const { cursor } = await prisma.$runCommandRaw({ listIndexes: 'CommunityMember' }) as unknown as {
      readonly cursor: { readonly firstBatch: ReadonlyArray<{ readonly name: string; readonly unique?: boolean }> };
    };
    return cursor.firstBatch.map(({ name, unique }) => (unique ? `${name} (unique)` : name)).sort();
  };

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    url = replicaSet.url('community_unique_pair');
    prisma = realPrisma(url);
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  beforeEach(async () => {
    await prisma.$runCommandRaw({ drop: 'CommunityMember' }).catch(() => undefined);
    await prisma.$runCommandRaw({ createIndexes: 'CommunityMember', indexes: [{ key: { communityId: 1, userId: 1 }, name: LOOKUP_INDEXES }] });
  });

  it('à blanc : elle mesure, elle n’écrit rien, elle sort en 2', async () => {
    const [first, second] = [await line(ANA), await line(ANA, { joinedAt: FEBRUARY })];

    const { code, text } = playMongoshMigration(url, MIGRATION);

    expect(text).toContain('Paires en double : 1');
    expect(code).toBe(2);
    expect(await lines(ANA)).toEqual([first.id, second.id].sort());
    expect(await indexes()).toEqual([LOOKUP_INDEXES, '_id_']);
  });

  it('appliquée : une ligne par paire, l’index unique à la place du simple ; rejouée, elle ne change rien', async () => {
    const eldest = await line(ANA);
    await line(ANA, { joinedAt: FEBRUARY });
    await line(BEN, { isActive: false, leftAt: FEBRUARY });
    const lastDeparture = await line(BEN, { isActive: false, leftAt: MAY });
    const alone = await line(CLEO, { role: 'moderator' });

    const first = playMongoshMigration(url, MIGRATION, { APPLY: '1' });
    const settled = [await lines(ANA), await lines(BEN), await lines(CLEO), await indexes()];
    const second = playMongoshMigration(url, MIGRATION, { APPLY: '1' });

    expect(first).toMatchObject({ code: 0 });
    expect(settled).toEqual([[eldest.id], [lastDeparture.id], [alone.id], ['CommunityMember_communityId_userId_key (unique)', '_id_']]);
    expect(second.text).toContain('Paires en double : 0');
    expect(second.code).toBe(0);
    expect([await lines(ANA), await lines(BEN), await lines(CLEO), await indexes()]).toEqual(settled);
  });

  it('des rangs différents : le plus haut reste, même plus récent', async () => {
    await line(ANA, { role: 'member' });
    const admin = await line(ANA, { role: 'admin', joinedAt: FEBRUARY });

    expect(playMongoshMigration(url, MIGRATION, { APPLY: '1' }).code).toBe(0);

    expect(await prisma.communityMember.findMany({ where: { communityId: CLUB, userId: ANA } })).toEqual([admin]);
  });

  it('un rang inconnu à côté d’un autre : sortie 2, rien n’est écrit, pas même sur une paire claire', async () => {
    await line(ANA, { role: 'admin' });
    await line(ANA, { role: 'owner' });
    await line(BEN);
    await line(BEN, { joinedAt: FEBRUARY });

    const { code, text } = playMongoshMigration(url, MIGRATION, { APPLY: '1' });

    expect(code).toBe(2);
    expect(text).toContain('à trancher à la main');
    expect(await prisma.communityMember.count()).toBe(4);
    expect(await indexes()).toEqual([LOOKUP_INDEXES, '_id_']);
  });

  it('une base vide de toute collection n’est pas un succès : sortie 2', () => {
    const { code, text } = playMongoshMigration(replicaSet.url('base_sans_collection'), MIGRATION, { APPLY: '1' });

    expect(code).toBe(2);
    expect(text).toContain('ILLISIBLE');
  });

  /**
   * Le vrai `mongosh` ne fait pas attendre un appel rendu depuis un `try` : une erreur de la base y traverse le `catch`,
   * et l'entrée standard sort en 0. Le lecteur synchrone des témoins ci-dessus ne peut pas le voir.
   */
  (MONGOSH ? it.each : it.skip.each)([
    ['un fichier', [SCRIPT], undefined],
    ['l’entrée standard', [], readFileSync(SCRIPT, 'utf8')],
  ])('sous le VRAI mongosh, lu depuis %s, une lecture que la base refuse sort en 2 et le dit', async (_case, args, input) => {
    await prisma.$runCommandRaw({ drop: 'CommunityMember' });
    await prisma.$runCommandRaw({ insert: 'Support', documents: [{ _id: 1 }] }).catch(() => undefined);
    await prisma.$runCommandRaw({ create: 'CommunityMember', viewOn: 'Support', pipeline: [{ $project: { communityId: { $divide: [1, 0] } } }] });

    const { status, stdout } = spawnSync('mongosh', [url, '--quiet', ...args], { input, env: { ...process.env, APPLY: '1' }, encoding: 'utf8', timeout: 60_000 });

    expect(stdout).toContain('ILLISIBLE');
    expect(stdout).not.toContain('Paires en double');
    expect(status).toBe(2);
  }, 70_000);

  (MONGOSH ? it : it.skip)('le VRAI mongosh, sur l’entrée standard, applique et rend le même état', async () => {
    await line(ANA);
    const admin = await line(ANA, { role: 'admin', joinedAt: FEBRUARY });

    const { status } = spawnSync('mongosh', [url, '--quiet'], { input: readFileSync(SCRIPT, 'utf8'), env: { ...process.env, APPLY: '1' }, encoding: 'utf8', timeout: 60_000 });

    expect(status).toBe(0);
    expect(await lines(ANA)).toEqual([admin.id]);
    expect(await indexes()).toEqual(['CommunityMember_communityId_userId_key (unique)', '_id_']);
  }, 70_000);
});
