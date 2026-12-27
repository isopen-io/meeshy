/**
 * Mettre en file coûte la même chose quelle que soit la longueur de la file
 * (#26458), et range exactement ce que la règle d'identité dit de ranger.
 *
 * Sur un `redis-server` réel : aucun double du dépôt n'exécute de Lua, et ces
 * règles vivent dans des scripts.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, beforeEach, afterAll } from '@jest/globals';
import { DELIVERY_QUEUE_MAX_PER_USER, type QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';
import type { CacheStore } from '../../../services/CacheStore';
import { RedisDeliveryQueue } from '../../../services/RedisDeliveryQueue';
import { startRedisServer, type RedisServerProcess } from '../../helpers/redis-server-process';
import { describeWithRedisServer } from '../../helpers/redis-server-suite';

const READER = 'reader-1';
const KEY = `delivery:queue:${READER}`;
const IDENTITIES = `delivery:identities:${READER}`;

type EventType = QueuedMessagePayload['eventType'];

const entry = (messageId: string, overrides: Partial<QueuedMessagePayload> = {}): QueuedMessagePayload => ({
  messageId,
  conversationId: 'c0c0c0c0c0c0c0c0c0c0c0c0',
  payload: { id: messageId, content: 'x'.repeat(600) },
  enqueuedAt: new Date().toISOString(),
  ...overrides,
});

const identityOf = (queued: QueuedMessagePayload) => `${queued.eventType ?? 'new'} ${queued.dedupKey ?? queued.messageId}`;

/** La règle, dite en TypeScript : un `new` déjà là se garde, tout le reste se remplace en queue. */
const afterEnqueue = (queue: readonly QueuedMessagePayload[], incoming: QueuedMessagePayload): readonly QueuedMessagePayload[] => {
  const twin = queue.find((queued) => identityOf(queued) === identityOf(incoming));
  if (twin && !incoming.eventType) return queue;
  return [...queue.filter((queued) => queued !== twin), incoming].slice(-DELIVERY_QUEUE_MAX_PER_USER);
};

/** Un tirage reproductible : la même suite d'opérations à chaque exécution. */
const seededPicker = (seed: number) => {
  let state = seed;
  return <T>(choices: readonly T[]): T => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return choices[Math.floor((state / 2_147_483_648) * choices.length)];
  };
};

describeWithRedisServer('la mise en file, sur un vrai Redis (#26458)', () => {
  let server: RedisServerProcess;
  let queue: RedisDeliveryQueue;

  const stored = async () => (await server.redis.lrange(KEY, 0, -1)).map((raw) => JSON.parse(raw) as QueuedMessagePayload);
  /** L'index nomme les entrées présentes et rien d'autre : une identité oubliée là grossirait sans fin. */
  const indexed = async () => (await server.redis.hkeys(IDENTITIES)).filter(Boolean).sort();
  const identitiesIn = (entries: readonly QueuedMessagePayload[]) => entries.map((queued) => identityOf(queued).replace(' ', '\n')).sort();
  const prefill = (count: number) =>
    server.redis.rpush(KEY, ...Array.from({ length: count }, (_, index) => JSON.stringify(entry(`ancien-${index}`))));

  beforeAll(async () => {
    server = await startRedisServer();
    queue = new RedisDeliveryQueue({ getNativeClient: () => server.redis } as unknown as CacheStore);
  }, 20_000);

  beforeEach(async () => {
    await server.redis.flushall();
  });

  afterAll(async () => {
    await server?.stop();
  });

  it('remplir une file pleine ne la relit pas : Redis compte lui-même ses lectures', async () => {
    await prefill(DELIVERY_QUEUE_MAX_PER_USER);
    await queue.enqueue(READER, entry('premier'));
    await server.redis.config('RESETSTAT');

    for (let index = 0; index < 50; index++) await queue.enqueue(READER, entry(`neuf-${index}`));

    // Le compte, plutôt qu'une durée : une borne en microsecondes tremble avec la
    // machine. 50 lectures de 500 entrées avant ce lot, aucune depuis.
    const reads = /cmdstat_lrange:calls=(\d+)/.exec(await server.redis.info('commandstats'))?.[1] ?? '0';
    expect(Number(reads)).toBe(0);
    expect((await stored()).map(({ messageId }) => messageId).slice(-2)).toEqual(['neuf-48', 'neuf-49']);
  });

  it('400 opérations tirées au sort rangent la file exactement comme la règle le dit', async () => {
    const pick = seededPicker(26_458);
    const ids = ['m-1', 'm-2', 'm-3', 'm-"4"', 'm-\\5'];
    const kinds: readonly EventType[] = [undefined, undefined, 'edited', 'deleted', 'reaction-added'];
    let expected: readonly QueuedMessagePayload[] = [];

    for (let step = 0; step < 400; step++) {
      const messageId = pick(ids);
      const eventType = pick(kinds);
      const incoming = entry(messageId, {
        payload: { step, cite: pick(ids) },
        ...(eventType && { eventType }),
        ...(eventType === 'reaction-added' && { dedupKey: `${messageId}:p-1:${pick(['👍', '"', '\\'])}` }),
      });
      await queue.enqueue(READER, incoming);
      expected = afterEnqueue(expected, incoming);
      if (pick([true, false, false, false, false, false, false])) {
        const doomed = pick(ids);
        await queue.purgeMessage(doomed);
        expected = expected.filter((queued) => queued.messageId !== doomed || !['new', 'edited'].includes(queued.eventType ?? 'new'));
      }
      if (step % 90 === 89) {
        expect(await queue.drain(READER)).toHaveLength(expected.length);
        expected = [];
      }
      expect(await stored()).toEqual(expected);
      expect(await indexed()).toEqual(identitiesIn(expected));
    }
  }, 30_000);

  it('au plafond, les plus anciennes partent, et une entrée partie peut revenir', async () => {
    await prefill(DELIVERY_QUEUE_MAX_PER_USER);

    await queue.enqueue(READER, entry('neuf-1'));
    await queue.enqueue(READER, entry('neuf-2'));

    const ids = (await stored()).map(({ messageId }) => messageId);
    expect(ids).toHaveLength(DELIVERY_QUEUE_MAX_PER_USER);
    expect([ids[0], ...ids.slice(-2)]).toEqual(['ancien-2', 'neuf-1', 'neuf-2']);
    expect(await indexed()).toEqual(identitiesIn(await stored()));

    await queue.enqueue(READER, entry('ancien-0'));
    await queue.enqueue(READER, entry('ancien-5'));
    expect((await stored()).map(({ messageId }) => messageId).slice(-2)).toEqual(['neuf-2', 'ancien-0']);
  });

  it('une entrée qui CITE un message n\'est pas ce message', async () => {
    await queue.enqueue(READER, entry('m-1', { payload: { replyTo: { messageId: 'm-2' }, messageId: 'm-2' } }));
    await queue.enqueue(READER, entry('m-2'));

    expect((await stored()).map(({ messageId }) => messageId)).toEqual(['m-1', 'm-2']);
  });

  it('une file écrite avant ce lot se lit telle quelle : ses doublons sont reconnus', async () => {
    await prefill(3);

    await queue.enqueue(READER, entry('ancien-1'));
    await queue.enqueue(READER, entry('ancien-1', { eventType: 'edited' }));

    expect((await stored()).map(identityOf)).toEqual(['new ancien-0', 'new ancien-1', 'new ancien-2', 'edited ancien-1']);
  });

  it('un index qui ment ne perd aucun message', async () => {
    await queue.enqueue(READER, entry('m-1'));
    await server.redis.hset(IDENTITIES, 'new\nm-2', '1');
    await server.redis.hset(IDENTITIES, 'edited\nm-2', '1');

    await queue.enqueue(READER, entry('m-2'));
    await queue.enqueue(READER, entry('m-2', { eventType: 'edited' }));

    expect((await stored()).map(identityOf)).toEqual(['new m-1', 'new m-2', 'edited m-2']);
  });

  it('l\'index ne survit ni au drain, ni à l\'expiration de sa file', async () => {
    await queue.enqueue(READER, entry('m-1'));
    expect(Math.abs((await server.redis.ttl(IDENTITIES)) - (await server.redis.ttl(KEY)))).toBeLessThanOrEqual(1);

    await queue.drain(READER);
    expect(await server.redis.keys('delivery:identities:*')).toEqual([]);

    await prefill(2);
    await queue.enqueue(READER, entry('ancien-1'));
    expect(await server.redis.ttl(IDENTITIES)).toBeGreaterThan(0);
  });

  it('le balayage horaire ne prend pas l\'index pour une file', async () => {
    await server.redis.rpush(KEY, JSON.stringify(entry('vieux', { enqueuedAt: new Date(Date.now() - 49 * 3_600_000).toISOString() })));
    await queue.enqueue(READER, entry('m-1'));

    expect(await queue.cleanup()).toBe(1);

    expect((await stored()).map(({ messageId }) => messageId)).toEqual(['m-1']);
    await queue.enqueue(READER, entry('m-1'));
    expect(await stored()).toHaveLength(1);
  });
});
