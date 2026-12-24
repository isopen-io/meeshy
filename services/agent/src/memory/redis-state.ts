import Redis from 'ioredis';
import type { MessageEntry, ToneProfile, AgentHistoryEntry } from '../graph/state';
import { readableWindow, type WindowRowReader } from './message-window';

function safeParse<T>(data: string, fallback: T, label: string): T {
  try {
    return JSON.parse(data) as T;
  } catch {
    console.error(`[RedisState] Corrupted ${label} data, returning fallback`);
    return fallback;
  }
}

export class RedisStateManager {
  constructor(private redis: Redis, private readWindowRows: WindowRowReader) {}

  private key(conversationId: string, suffix: string): string {
    return `agent:${suffix}:${conversationId}`;
  }

  private async storedMessages(conversationId: string): Promise<MessageEntry[]> {
    const data = await this.redis.get(this.key(conversationId, 'messages'));
    if (!data) return [];
    return safeParse<MessageEntry[]>(data, [], `messages:${conversationId}`);
  }

  private async readable(entries: readonly MessageEntry[]): Promise<MessageEntry[]> {
    if (entries.length === 0) return [];
    return readableWindow(entries, await this.readWindowRows(entries.map((entry) => entry.id)), new Date());
  }

  /**
   * La fenêtre, sans ce qui ne se lit plus. Elle rejette quand la base ne répond
   * pas : aucun texte ne part vers un modèle sans qu'on sache s'il se lit encore.
   * Elle n'écrit jamais — le chemin de lecture du pont la partage.
   */
  async getMessages(conversationId: string): Promise<MessageEntry[]> {
    return this.readable(await this.storedMessages(conversationId));
  }

  /**
   * Ajoute un message et retire au passage ce qui ne se lit plus. Une base qui ne
   * répond pas ne fait perdre aucun message : la lecture suivante tranchera.
   */
  async appendMessage(conversationId: string, entry: MessageEntry, windowSize: number): Promise<MessageEntry[]> {
    const entries = [...(await this.storedMessages(conversationId)), entry];
    const kept = await this.readable(entries).catch((err: unknown) => {
      console.warn(`[RedisState] Window of conv=${conversationId} kept unread:`, err instanceof Error ? err.message : 'unknown');
      return entries;
    });
    const window = kept.slice(-windowSize);
    await this.setMessages(conversationId, window);
    return window;
  }

  async setMessages(conversationId: string, messages: MessageEntry[]): Promise<void> {
    await this.redis.set(this.key(conversationId, 'messages'), JSON.stringify(messages), 'EX', 3600); // 1h
  }

  async getSummary(conversationId: string): Promise<string> {
    return (await this.redis.get(this.key(conversationId, 'summary'))) ?? '';
  }

  async setSummary(conversationId: string, summary: string): Promise<void> {
    await this.redis.set(this.key(conversationId, 'summary'), summary, 'EX', 7200); // 2h — summaries change slower
  }

  async getToneProfiles(conversationId: string): Promise<Record<string, ToneProfile>> {
    const data = await this.redis.get(this.key(conversationId, 'profiles'));
    if (!data) return {};
    return safeParse<Record<string, ToneProfile>>(data, {}, `profiles:${conversationId}`);
  }

  async setToneProfiles(conversationId: string, profiles: Record<string, ToneProfile>): Promise<void> {
    await this.redis.set(this.key(conversationId, 'profiles'), JSON.stringify(profiles), 'EX', 86400); // 24h — profiles change slowly
  }

  /** #26374 — le résumé et les profils qu'un passage avait rangés. */
  async forgetAnalysis(conversationId: string): Promise<void> {
    await this.redis.del(this.key(conversationId, 'summary'), this.key(conversationId, 'profiles'));
  }

  async setCooldown(conversationId: string, userId: string, seconds: number): Promise<void> {
    const ttl = Math.max(1, Math.floor(seconds));
    await this.redis.set(`agent:cooldown:${conversationId}:${userId}`, '1', 'EX', ttl);
  }

  async isOnCooldown(conversationId: string, userId: string): Promise<boolean> {
    return (await this.redis.exists(`agent:cooldown:${conversationId}:${userId}`)) === 1;
  }

  async getAgentHistory(conversationId: string): Promise<AgentHistoryEntry[]> {
    const data = await this.redis.get(this.key(conversationId, 'history'));
    if (!data) return [];
    return safeParse<AgentHistoryEntry[]>(data, [], `history:${conversationId}`);
  }

  async setAgentHistory(conversationId: string, history: AgentHistoryEntry[]): Promise<void> {
    const trimmed = history.slice(-100);
    await this.redis.set(this.key(conversationId, 'history'), JSON.stringify(trimmed), 'EX', 259200);
  }

  async getTodayActiveUserIds(conversationId: string): Promise<string[]> {
    const date = new Date().toISOString().slice(0, 10);
    const key = `agent:budget:${conversationId}:${date}:users`;
    return this.redis.smembers(key);
  }

  async getLastAgentUserId(conversationId: string): Promise<string | null> {
    return this.redis.get(`agent:last-user:${conversationId}`);
  }

  async setLastAgentUserId(conversationId: string, userId: string): Promise<void> {
    await this.redis.set(`agent:last-user:${conversationId}`, userId, 'EX', 86400);
  }
}
