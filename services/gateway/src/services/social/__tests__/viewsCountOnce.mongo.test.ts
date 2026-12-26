/**
 * #26475 — UNE VUE COMPTE UNE FOIS, MÊME QUAND LA BASE FLANCHE. Vrai MongoDB, vrai
 * `PostService`, vraie ingestion : l'écriture choisie échoue une fois, puis le client
 * renvoie le même événement — deux fois, comme une file qui n'a pas vu l'accusé.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { ingestSocialEvents, type SocialEvent, type SocialEventsActor, type SocialEventsDeps } from '../../../routes/social/events';
import { PostService } from '../../PostService';
import { ensureSocialEventIndexesByCommand } from '../socialEventIndexes';

type Prisma = ReturnType<typeof realPrisma>;
type Command = Record<string, unknown>;

const READER: SocialEventsActor = { kind: 'user', userId: 'bb0000000000000000000001' };
const VISITOR: SocialEventsActor = { kind: 'anonymous', readerKey: 'f'.repeat(64) };
const AUTHOR = 'bb0000000000000000000002';

const outage = () => Object.assign(new Error('base indisponible'), { code: 'P2024' });
const eventId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describeWithMongod('une vue dont l’écriture échoue se renvoie, et ne compte qu’une fois', () => {
  let replicaSet: ReplicaSet;
  let prisma: Prisma;
  let posts = 0;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('views_count_once'));
    await ensureSocialEventIndexesByCommand(prisma as never);
    for (const [collection, key] of [['PostView', { postId: 1, userId: 1 }], ['AnonymousPostOpen', { postId: 1, sessionKey: 1 }]] as const) {
      await prisma.$runCommandRaw({ createIndexes: collection, indexes: [{ key, name: 'unique_reader', unique: true }] });
    }
    for (const [id, username] of [['bb0000000000000000000001', 'lectrice'], [AUTHOR, 'autrice']] as const) {
      await prisma.user.create({ data: { id, username, email: `${username}@example.test`, password: 'x', firstName: username, lastName: 'A' } });
    }
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const publish = async () => {
    posts += 1;
    return (await prisma.post.create({ data: { authorId: AUTHOR, type: 'POST', visibility: 'PUBLIC', content: `p${posts}` } })).id;
  };

  /** Le même client, dont l'écriture choisie échoue UNE fois. */
  const failingOnce = (fails: (write: string, command?: Command) => boolean): Prisma => {
    let left = 1;
    const refuse = (write: string, command?: Command) => {
      if (left === 0 || !fails(write, command)) return false;
      left -= 1;
      return true;
    };
    const guard = (target: object, name: string): object => new Proxy(target, {
      get: (inner, key) => {
        const value = (inner as Record<string | symbol, unknown>)[key];
        const path = name ? `${name}.${String(key)}` : String(key);
        if (typeof value === 'function') {
          return (...args: unknown[]) =>
            refuse(path, args[0] as Command) ? Promise.reject(outage()) : (value as (...a: unknown[]) => unknown).apply(inner, args);
        }
        return typeof value === 'object' && value !== null && !name ? guard(value, path) : value;
      },
    });
    return guard(prisma, '') as Prisma;
  };

  const depsOf = (client: Prisma) => ({
    prisma: client,
    fastify: { prisma: client },
    postService: new PostService(client as never, {} as never),
  }) as unknown as SocialEventsDeps;

  const send = (client: Prisma, actor: SocialEventsActor, events: readonly SocialEvent[]) =>
    ingestSocialEvents(depsOf(client), events, actor).then(() => 'enregistré', () => 'à renvoyer');

  const reachOf = (id: string) => prisma.post.findUniqueOrThrow({
    where: { id }, select: { viewCount: true, uniqueViewCount: true },
  });

  const rowsOf = async (postId: string) =>
    (await prisma.postView.count({ where: { postId } })) + (await prisma.anonymousPostOpen.count({ where: { postId } }));

  it.each([
    ['la ligne d’un compte', READER, (write: string) => write === 'postView.create'],
    ['le compteur, pour un compte', READER, (_: string, command?: Command) => command?.update === 'Post'],
    ['la ligne d’un lecteur sans compte', VISITOR, (write: string) => write === 'anonymousPostOpen.create'],
    ['le compteur, pour un lecteur sans compte', VISITOR, (_: string, command?: Command) => command?.update === 'Post'],
  ] as const)('%s ne s’écrit pas', async (_label, actor, fails) => {
    const postId = await publish();
    const view: SocialEvent = { type: 'view', postId, eventId: eventId(posts) };

    expect(await send(failingOnce(fails), actor, [view])).toBe('à renvoyer');
    expect(await rowsOf(postId)).toBe(0);
    expect(await send(prisma, actor, [view])).toBe('enregistré');
    expect(await send(prisma, actor, [view])).toBe('enregistré');

    expect(await reachOf(postId)).toEqual({ viewCount: 1, uniqueViewCount: 1 });
    expect(await rowsOf(postId)).toBe(1);
  }, 30_000);

  it('un post au compteur illisible ne prive pas les autres posts du lot de leurs impressions', async () => {
    const [damaged, healthy] = [await publish(), await publish()];
    await prisma.$runCommandRaw({ update: 'Post', updates: [{ q: { _id: { $oid: damaged } }, u: { $set: { impressionCount: 'abîmé' } } }] });
    const shown = (postId: string): SocialEvent => ({ type: 'impression', postId, source: 'feed' });

    expect(await send(prisma, READER, [shown(damaged), shown(healthy), shown(healthy)])).toBe('enregistré');

    expect(await prisma.post.findUniqueOrThrow({ where: { id: healthy }, select: { impressionCount: true } })).toEqual({ impressionCount: 2 });
  }, 30_000);
});
