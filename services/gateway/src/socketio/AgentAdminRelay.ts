import Redis from 'ioredis';
import type { ServerEmitIO } from './serverEmit';
import {
  AGENT_ADMIN_EVENT_CHANNEL,
  AGENT_ADMIN_EVENT_KINDS,
  ROOMS,
  SERVER_EVENTS,
  type AgentAdminEventData,
  type AgentAdminEventKind,
} from '@meeshy/shared/types/socketio-events';
import { logger } from '../utils/logger';
import { isRedisConnectionError, redisReconnectDelay } from '../services/CacheStore';

const RELAY_RECONNECT_WARN_AFTER = 4;

type RedisSubscriber = Pick<Redis, 'connect' | 'subscribe' | 'unsubscribe' | 'quit' | 'on' | 'once'>;

export function parseAgentAdminEvent(message: string): AgentAdminEventData | null {
  try {
    const parsed: unknown = JSON.parse(message);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { kind, conversationId } = parsed as { kind?: unknown; conversationId?: unknown };
    if (typeof kind !== 'string' || !(AGENT_ADMIN_EVENT_KINDS as readonly string[]).includes(kind)) return null;
    if (conversationId === undefined) return { kind: kind as AgentAdminEventKind };
    if (typeof conversationId !== 'string') return null;
    return { kind: kind as AgentAdminEventKind, conversationId };
  } catch {
    return null;
  }
}

function createDefaultSubscriber(): RedisSubscriber | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  return new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: (times: number) => {
      if (times === RELAY_RECONNECT_WARN_AFTER) logger.warn('AgentAdminRelay redis unreachable, reconnecting');
      return redisReconnectDelay(times);
    },
  });
}

/**
 * Relaie le canal Redis `agent:admin-event` (publié par le service agent et
 * les routes admin gateway) vers la room Socket.IO `admin:agent`.
 * Connexion Redis dédiée : une connexion en mode subscribe ne peut exécuter
 * aucune autre commande, d'où l'impossibilité de réutiliser le CacheStore.
 */
export class AgentAdminRelay {
  private subscriber: RedisSubscriber | null = null;

  constructor(
    private io: ServerEmitIO,
    private createSubscriber: () => RedisSubscriber | null = createDefaultSubscriber,
  ) {}

  async start(): Promise<void> {
    if (this.subscriber) return;
    const subscriber = this.createSubscriber();
    if (!subscriber) {
      logger.warn('AgentAdminRelay disabled: no REDIS_URL configured');
      return;
    }
    this.subscriber = subscriber;

    subscriber.on('error', (error: Error) => {
      if (isRedisConnectionError(error)) return;
      logger.warn('AgentAdminRelay redis error', { error: error.message });
    });

    subscriber.on('message', (channel: string, message: string) => {
      if (channel !== AGENT_ADMIN_EVENT_CHANNEL) return;
      const event = parseAgentAdminEvent(message);
      if (!event) {
        logger.warn('AgentAdminRelay ignored invalid payload', { message });
        return;
      }
      this.io.to(ROOMS.adminAgent()).emit(SERVER_EVENTS.AGENT_ADMIN_EVENT, event);
    });

    // Le subscriber est créé lazyConnect + enableOfflineQueue:false : un
    // subscribe() émis avant l'établissement du stream est REJETÉ («Stream
    // isn't writeable») — connect() explicite d'abord, sinon le relay ne
    // démarre jamais (observé à chaque boot en prod).
    // Redis absent au démarrage (#21503) : ioredis continue de se reconnecter, et l'abonnement part à la première
    // connexion prête. Ensuite, `autoResubscribe` d'ioredis le rejoue à chaque reconnexion.
    try {
      await subscriber.connect();
    } catch (error) {
      logger.warn('AgentAdminRelay waiting for redis', { error: error instanceof Error ? error.message : String(error) });
      subscriber.once('ready', () => {
        this.subscribe(subscriber).catch((err) => logger.warn('AgentAdminRelay subscribe failed', { err }));
      });
      return;
    }
    await this.subscribe(subscriber);
  }

  private async subscribe(subscriber: RedisSubscriber): Promise<void> {
    if (this.subscriber !== subscriber) return;
    await subscriber.subscribe(AGENT_ADMIN_EVENT_CHANNEL);
    logger.info('AgentAdminRelay subscribed', { channel: AGENT_ADMIN_EVENT_CHANNEL });
  }

  async stop(): Promise<void> {
    if (!this.subscriber) return;
    const subscriber = this.subscriber;
    this.subscriber = null;
    await subscriber.unsubscribe(AGENT_ADMIN_EVENT_CHANNEL).catch((err) => logger.debug('AgentAdminRelay: unsubscribe error on stop', { err }));
    await subscriber.quit().catch((err) => logger.debug('AgentAdminRelay: quit error on stop', { err }));
  }
}
