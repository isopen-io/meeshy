/**
 * Une entrée qu'on ne peut pas rouvrir MAINTENANT revient dans Redis (#26458).
 *
 * Le script de remise ne compilait pas : Redis le refusait en entier, et
 * l'entrée finissait en mémoire, où un redémarrage la perd et où le plafond est
 * de 50. Les doubles de Redis n'exécutent pas le Lua : seul un vrai serveur le voit.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll } from '@jest/globals';
import type { QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';
import type { CacheStore } from '../../../services/CacheStore';
import type { DeliveryQueueSealer } from '../../../services/deliveryQueueSealing';
import { RedisDeliveryQueue } from '../../../services/RedisDeliveryQueue';
import { startRedisServer, type RedisServerProcess } from '../../helpers/redis-server-process';
import { describeWithRedisServer } from '../../helpers/redis-server-suite';

const READER = 'reader-1';
const KEY = `delivery:queue:${READER}`;

describeWithRedisServer('remise d\'une entrée scellée illisible pour l\'instant', () => {
  let server: RedisServerProcess;

  beforeAll(async () => {
    server = await startRedisServer();
  }, 20_000);

  afterAll(async () => {
    await server?.stop();
  });

  it('elle retourne dans Redis, scellée et dans l\'ordre, et se rejoue plus tard', async () => {
    let keysReachable = false;
    const sealer: DeliveryQueueSealer = {
      seal: async (entry) => ({ ...entry, payload: {}, sealedPayload: 'sceau' as never }),
      open: async ({ sealedPayload: _sealed, ...entry }) => {
        if (!keysReachable) throw new Error('base des clés injoignable');
        return { ...entry, payload: { content: 'bonjour' } };
      },
    };
    const queue = new RedisDeliveryQueue({ getNativeClient: () => server.redis } as unknown as CacheStore, sealer);
    const entry = (messageId: string, ageMs: number): QueuedMessagePayload => ({
      messageId, conversationId: 'c0c0c0c0c0c0c0c0c0c0c0c0', payload: { content: 'bonjour' }, enqueuedAt: new Date(Date.now() - ageMs).toISOString(),
    });
    await queue.enqueue(READER, entry('m-1', 2_000), { sealAtRest: true });
    await queue.enqueue(READER, entry('m-2', 1_000), { sealAtRest: true });

    expect(await queue.drain(READER)).toEqual([]);

    const stored = (await server.redis.lrange(KEY, 0, -1)).map((raw) => JSON.parse(raw) as QueuedMessagePayload);
    expect(stored.map(({ messageId, sealedPayload }) => [messageId, sealedPayload])).toEqual([['m-1', 'sceau'], ['m-2', 'sceau']]);

    keysReachable = true;
    expect((await queue.drain(READER)).map(({ messageId }) => messageId)).toEqual(['m-1', 'm-2']);
  });
});
