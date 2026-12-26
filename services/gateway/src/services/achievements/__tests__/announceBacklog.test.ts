/** @jest-environment node */
import { describe, expect, it, jest } from '@jest/globals';
import { ANNOUNCE_BACKLOG_KEY, createAnnounceBacklog, type DueAnnouncement } from '../announceBacklog';

const due: DueAnnouncement = { userId: 'u1', family: 'conversation.join.count', tier: 10, since: 1_000 };

/** Un hachage Redis, qui survit au processus ; `down` : toute commande est refusée. */
const redisHash = () => {
  const hash = new Map<string, string>();
  const state = { down: false };
  const answer = async <T>(run: () => T): Promise<T> => {
    if (state.down) throw new Error('ECONNREFUSED');
    return run();
  };
  const client = {
    hset: jest.fn((key: string, field: string, value: string) => answer(() => { hash.set(`${key} ${field}`, value); return 1; })),
    hvals: jest.fn(() => answer(() => [...hash.values()])),
    hdel: jest.fn((key: string, field: string) => answer(() => Number(hash.delete(`${key} ${field}`)))),
  };
  return { state, hash, resolve: () => client as never };
};

describe('les annonces de succès retenues', () => {
  it('survivent au redémarrage, dans Redis, sous une clé sans expiration', async () => {
    const redis = redisHash();
    await createAnnounceBacklog(redis.resolve).record(due);

    expect(await createAnnounceBacklog(redis.resolve).pending()).toEqual([due]);
    expect([...redis.hash.keys()]).toEqual([`${ANNOUNCE_BACKLOG_KEY} u1:conversation.join.count:10`]);
  });

  it('Redis refuse : elles attendent en mémoire, et se lisent une fois Redis revenu', async () => {
    const redis = redisHash();
    const backlog = createAnnounceBacklog(redis.resolve);
    redis.state.down = true;
    await backlog.record(due);
    expect(await backlog.pending()).toEqual([due]);

    redis.state.down = false;
    expect(await backlog.pending()).toEqual([due]);
    await backlog.settle(due);
    expect(await backlog.pending()).toEqual([]);
  });

  it('une même annonce inscrite deux fois n’attend qu’une fois', async () => {
    const backlog = createAnnounceBacklog(redisHash().resolve);
    await Promise.all([backlog.record(due), backlog.record(due)]);

    expect(await backlog.pending()).toEqual([due]);
  });

  it('une valeur illisible n’arrête pas la lecture des autres', async () => {
    const redis = redisHash();
    redis.hash.set('x', '{"userId":1}').set('y', 'pas du json');
    const backlog = createAnnounceBacklog(redis.resolve);
    await backlog.record(due);

    expect(await backlog.pending()).toEqual([due]);
  });
});
