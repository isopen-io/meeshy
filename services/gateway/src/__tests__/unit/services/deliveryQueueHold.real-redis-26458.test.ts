/**
 * Une prise rendue retourne d'où elle vient, telle qu'elle était stockée
 * (#26458) — sur un `redis-server` réel : ce que Redis garde est le sujet.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, beforeEach, afterAll } from '@jest/globals';
import type { QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';
import type { CacheStore } from '../../../services/CacheStore';
import { ReplayHold } from '../../../services/deliveryQueueHold';
import type { DeliveryQueueSealer } from '../../../services/deliveryQueueSealing';
import { RedisDeliveryQueue } from '../../../services/RedisDeliveryQueue';
import { startRedisServer, type RedisServerProcess } from '../../helpers/redis-server-process';
import { describeWithRedisServer } from '../../helpers/redis-server-suite';

const READER = 'reader-1';
const KEY = `delivery:queue:${READER}`;
const SECRET = 'rendez-vous à la porte B';

const entry = (messageId: string, overrides: Partial<QueuedMessagePayload> = {}): QueuedMessagePayload => ({
  messageId,
  conversationId: 'c0c0c0c0c0c0c0c0c0c0c0c0',
  payload: { id: messageId, content: SECRET },
  enqueuedAt: new Date(Date.now() - 60_000).toISOString(),
  ...overrides,
});

/** Un sceau réversible : ce témoin regarde OÙ va le clair, pas la cryptographie. */
const sealer = (refuses: () => boolean = () => false): DeliveryQueueSealer => ({
  seal: async (plain) => {
    if (refuses()) throw new Error('base des clés injoignable');
    return { ...plain, payload: {}, sealedPayload: Buffer.from(JSON.stringify(plain.payload)).toString('base64') as never };
  },
  open: async ({ sealedPayload, ...rest }) => ({
    ...rest, payload: JSON.parse(Buffer.from(String(sealedPayload), 'base64').toString()) as Record<string, unknown>,
  }),
});

describeWithRedisServer('la prise d\'un rejeu, sur un vrai Redis (#26458)', () => {
  let server: RedisServerProcess;
  let store: CacheStore;

  const queueWith = (seal: DeliveryQueueSealer | null = null) =>
    new RedisDeliveryQueue(store, seal, { soleInstance: { isSoleInstance: () => true } });
  const storedIds = async () => (await server.redis.lrange(KEY, 0, -1)).map((raw) => (JSON.parse(raw) as QueuedMessagePayload).messageId);

  beforeAll(async () => {
    server = await startRedisServer();
    store = { getNativeClient: () => server.redis } as unknown as CacheStore;
  }, 20_000);

  beforeEach(async () => {
    await server.redis.flushall();
  });

  afterAll(async () => {
    await server?.stop();
  });

  it('rendue, elle revient à l\'identique, octet pour octet et dans l\'ordre', async () => {
    const queue = queueWith();
    await queue.enqueue(READER, entry('m-1'));
    await queue.enqueue(READER, entry('m-1', { eventType: 'edited' }));
    await queue.enqueue(READER, entry('m-2'));
    const before = await server.redis.lrange(KEY, 0, -1);
    const hold = new ReplayHold();

    await queue.drain(READER, hold);
    expect(await server.redis.exists(KEY)).toBe(0);
    await hold.returnToQueue();

    expect(await server.redis.lrange(KEY, 0, -1)).toEqual(before);
    expect(await server.redis.ttl(KEY)).toBeGreaterThan(0);
  });

  it('confirmée, elle ne revient jamais, même si la socket meurt ensuite', async () => {
    const queue = queueWith();
    await queue.enqueue(READER, entry('m-1'));
    const hold = new ReplayHold();

    await queue.drain(READER, hold);
    hold.confirm();
    await hold.returnToQueue();

    expect(await server.redis.exists(KEY)).toBe(0);
  });

  it('une entrée scellée revient scellée : Redis ne voit pas le clair que le rejeu a rouvert', async () => {
    const queue = queueWith(sealer());
    await queue.enqueue(READER, entry('m-1'), { sealAtRest: true });
    const hold = new ReplayHold();

    const [opened] = await queue.drain(READER, hold);
    expect(opened.payload).toEqual({ id: 'm-1', content: SECRET });
    await hold.returnToQueue();

    const [raw] = await server.redis.lrange(KEY, 0, -1);
    expect(raw).not.toContain(SECRET);
    expect((await queue.drain(READER))[0].payload).toEqual({ id: 'm-1', content: SECRET });
  });

  it('un clair gardé faute de sceau retourne dans le tas, jamais dans Redis', async () => {
    const queue = queueWith(sealer(() => true));
    await queue.enqueue(READER, entry('m-1'), { sealAtRest: true });
    const hold = new ReplayHold();

    await queue.drain(READER, hold);
    await hold.returnToQueue();

    expect(await server.redis.exists(KEY)).toBe(0);
    expect((await queue.drain(READER)).map(({ messageId }) => messageId)).toEqual(['m-1']);
  });

  it('une édition arrivée entre-temps l\'emporte sur celle que la prise rend', async () => {
    const queue = queueWith();
    await queue.enqueue(READER, entry('m-1', { eventType: 'edited', payload: { content: 'ancienne' } }));
    const hold = new ReplayHold();
    await queue.drain(READER, hold);

    await queue.enqueue(READER, entry('m-1', { eventType: 'edited', payload: { content: 'nouvelle' }, enqueuedAt: new Date().toISOString() }));
    await hold.returnToQueue();

    expect((await queue.drain(READER)).map(({ payload }) => payload.content)).toEqual(['nouvelle']);
  });

  it('un message détruit pendant le vol ne revient pas ; sa suppression, si', async () => {
    const queue = queueWith();
    await queue.enqueue(READER, entry('m-1'));
    await queue.enqueue(READER, entry('m-1', { eventType: 'deleted', payload: { messageId: 'm-1' } }));
    await queue.enqueue(READER, entry('m-2'));
    const hold = new ReplayHold();
    await queue.drain(READER, hold);

    expect(await queue.purgeMessage('m-1')).toBe(1);
    await hold.returnToQueue();

    expect(await storedIds()).toEqual(['m-1', 'm-2']);
    expect((await server.redis.lrange(KEY, 0, -1)).join('')).toContain('"eventType":"deleted"');
  });

  it('un message détruit par une AUTRE passerelle pendant le vol ne revient pas ; sa suppression, si', async () => {
    const holder = queueWith();
    await holder.enqueue(READER, entry('m-1'));
    await holder.enqueue(READER, entry('m-1', { eventType: 'deleted', payload: { messageId: 'm-1' } }));
    await holder.enqueue(READER, entry('m-2'));
    const hold = new ReplayHold();
    await holder.drain(READER, hold);

    await queueWith().purgeMessage('m-1');
    await hold.returnToQueue();

    expect(await storedIds()).toEqual(['m-1', 'm-2']);
    expect((await server.redis.lrange(KEY, 0, -1)).join('')).toContain('"eventType":"deleted"');
  });

  it('une prise rendue PENDANT la destruction ne ramène pas le texte, ni dans Redis ni dans le tas', async () => {
    const queue = queueWith(sealer(() => true));
    await queue.enqueue(READER, entry('m-1'), { sealAtRest: true });
    await queueWith().enqueue(READER, entry('m-2'));
    const hold = new ReplayHold();
    expect(await queue.drain(READER, hold)).toHaveLength(2);

    await Promise.all([queue.purgeMessage('m-1'), queue.purgeMessage('m-2'), hold.returnToQueue()]);

    expect(await storedIds()).toEqual([]);
    expect(await queue.drain(READER)).toEqual([]);
  });

  it('sans prise, un drain reste définitif', async () => {
    const queue = queueWith();
    await queue.enqueue(READER, entry('m-1'));

    expect(await queue.drain(READER)).toHaveLength(1);

    expect(await server.redis.exists(KEY)).toBe(0);
    expect(await queue.drain(READER)).toEqual([]);
  });
});
