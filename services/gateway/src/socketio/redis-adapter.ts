/**
 * Socket.IO Redis adapter wiring (#3723) — lets multiple gateway instances
 * share broadcast fan-out: an event emitted on one instance (io.to(room).emit(...))
 * reaches sockets connected to any other instance subscribed to the same Redis.
 *
 * Without REDIS_URL, the server keeps Socket.IO's default in-memory adapter —
 * exactly today's single-instance behavior. This mirrors RedisCacheStore's
 * fallback (services/gateway/src/services/CacheStore.ts): Redis is additive,
 * never a hard dependency to boot the gateway.
 */
import Redis from 'ioredis';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Server as SocketIOServer } from 'socket.io';
import { declaredGatewayInstances } from '../services/gatewayInstanceCensus';
import { enhancedLogger } from '../utils/logger-enhanced';
import { outageSafeCommands } from './redis-adapter-outage';

const logger = enhancedLogger.child({ module: 'SocketIORedisAdapter' });

/**
 * LES SERVEURS DONT L'ADAPTATEUR DE GRAPPE EST POSÉ (#23711).
 *
 * Un vrai `Server` porte TOUJOURS `serverSideEmit` : sans adaptateur de
 * grappe, `InMemoryAdapter` s'y contente d'un `console.warn('this adapter does
 * not support the serverSideEmit() functionality')` (mesuré sur
 * `socket.io-adapter@2.5.9`). La surface ne dit donc pas si un canal ENTRE
 * NŒUDS existe, et une détection par la surface ferait écrire cet
 * avertissement sur le déploiement d'aujourd'hui, qui est mono-nœud.
 *
 * Le fait est déclaré ici parce que c'est le seul site qui le connaisse — un
 * `WeakSet` et non un drapeau de processus : deux serveurs coexistent dans un
 * même processus dès qu'un témoin monte deux nœuds.
 */
const clusterAdapterServers = new WeakSet<object>();

/** Ce serveur partage-t-il ses diffusions avec d'autres instances ? */
export const hasSocketIOClusterAdapter = (io: object): boolean => clusterAdapterServers.has(io);

export type SocketIORedisAdapterHandle = {
  /** True once both pub/sub connections have completed their handshake. */
  isConnected(): boolean;
  close(): Promise<void>;
};

/**
 * `@socket.io/redis-adapter` fires these commands without awaiting or catching
 * them. At shutdown (#11468), the sockets' departures still broadcast presence
 * while `close()` has already dropped the connection: each command rejected
 * with « Connection is closed. » and reached the process as an UNHANDLED
 * rejection. Observing the promise logs the failure and leaves it to any
 * caller that does await it.
 */
const FIRE_AND_FORGET_COMMANDS: ReadonlySet<PropertyKey> = new Set(['publish', 'subscribe', 'psubscribe', 'unsubscribe', 'punsubscribe']);

function withObservedCommands(client: Redis, role: 'pub' | 'sub', overrides: object = {}): Redis {
  return new Proxy(client, {
    get(target, property) {
      const value: unknown = Reflect.has(overrides, property) ? Reflect.get(overrides, property) : Reflect.get(target, property, target);
      if (!FIRE_AND_FORGET_COMMANDS.has(property) || typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const result: unknown = value.apply(target, args);
        if (result instanceof Promise) {
          result.catch((err: unknown) => logger.warn('Socket.IO Redis adapter command failed', { role, command: String(property), err }));
        }
        return result;
      };
    },
  });
}

/**
 * Attaches the Redis pub/sub adapter to `io` when a Redis URL is configured.
 * Returns `null` when no URL is available, or when the deployment DECLARES a
 * single instance (`GATEWAY_INSTANCES=1`): the caller keeps the default
 * single-process adapter, and Redis leaves the broadcast path. Undeclared, the
 * adapter is attached as before; the instance census reports a wrong claim.
 */
export function attachSocketIORedisAdapter(
  io: SocketIOServer,
  redisUrl?: string
): SocketIORedisAdapterHandle | null {
  const url = redisUrl ?? process.env.REDIS_URL;

  if (!url) {
    logger.warn(
      'REDIS_URL not set — Socket.IO keeps its in-memory adapter; events broadcast on this instance will NOT reach other gateway instances'
    );
    return null;
  }

  if (declaredGatewayInstances(process.env) === 1) {
    logger.info('A single gateway instance is declared — Socket.IO keeps its in-memory adapter');
    return null;
  }

  const pubClient = new Redis(url, { maxRetriesPerRequest: null });
  const subClient = pubClient.duplicate();

  let connectedCount = 0;
  const onReady = () => {
    connectedCount += 1;
  };
  pubClient.on('ready', onReady);
  subClient.on('ready', onReady);
  pubClient.on('error', (err) => logger.error('Socket.IO Redis adapter pub client error', { err }));
  subClient.on('error', (err) => logger.error('Socket.IO Redis adapter sub client error', { err }));

  const relay = outageSafeCommands(
    { publish: (channel, payload) => pubClient.publish(channel, payload), call: (command, args) => pubClient.call(command, [...args]) },
    logger
  );
  io.adapter(createAdapter(withObservedCommands(pubClient, 'pub', relay), withObservedCommands(subClient, 'sub')));
  clusterAdapterServers.add(io);
  logger.info('Socket.IO Redis adapter attached — broadcasts now fan out across gateway instances sharing this Redis');

  return {
    isConnected: () => connectedCount >= 2,
    async close() {
      // Le fait se retire AVEC la connexion, par cohérence — **et ce retrait
      // ne protège aucun consommateur d'aujourd'hui**, mesuré par l'audit
      // adversarial de #23711 : son unique lecteur (`LocationHandler`) résout
      // le fait UNE fois, dans son constructeur, et garde `io` à vie. Après un
      // `close()` il relaierait donc encore ; ce qui l'en empêche est l'ORDRE
      // de l'arrêt (`MeeshySocketIOManager.close()` fait `dispose()` du handler
      // AVANT de fermer l'adaptateur), pas cette ligne.
      //
      // Elle reste parce qu'un lecteur qui résoudrait le fait à CHAQUE relais
      // serait correct, et qu'un fait faux sur un adaptateur fermé serait alors
      // un vrai défaut. Ce qu'elle ne fait pas est écrit ici plutôt que
      // supposé.
      clusterAdapterServers.delete(io);
      pubClient.off('ready', onReady);
      subClient.off('ready', onReady);
      // `disconnect()` (not `quit()`): the adapter's subscriber connection
      // can have a pub/sub command permanently in flight, which makes
      // `quit()` race a reply that never comes. `disconnect()` drops the
      // socket immediately — safe here since the process is shutting this
      // adapter down, not expecting any more replies.
      pubClient.disconnect();
      subClient.disconnect();
    },
  };
}
