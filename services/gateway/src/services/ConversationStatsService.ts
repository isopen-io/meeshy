import { PrismaClient } from '@meeshy/shared/prisma/client';
import { normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import { scanLiveParticipants } from '../socketio/conversationAudienceRooms';
import { guardedInterval } from '../utils/guarded-timer';
import { enhancedLogger } from '../utils/logger-enhanced';

/**
 * Canonicalise un code de langue avant qu'il ne serve de CLÉ à un compteur.
 *
 * `Message.originalLanguage` et `User.systemLanguage` sont persistés VERBATIM
 * (aucune normalisation à l'écriture) : des valeurs BCP-47 région-taguées ou en
 * casse mixte issues du web (`Accept-Language`) et d'iOS
 * (`Locale.current.identifier`) — `'en-US'`, `'pt-BR'`, `'FR'`, `'fr_FR'` — les
 * atteignent intactes. Sans passer par la SSOT de déduplication
 * ({@link normalizeLanguageForDedup} : casse repliée ET région strippée),
 * `'en'`, `'EN'` et `'en-US'` compteraient pour TROIS langues distinctes et le
 * `languageCount` dérivé serait gonflé — le défaut exact déjà fermé sur
 * l'agrégat `spokenLanguages` (`routes/anonymous.ts`).
 *
 * Un code vide/blanc est préservé tel quel (repli terminal `''`), sans quoi la
 * SSOT le replierait sur `''` : le comportement d'un bucket vide historique
 * reste inchangé, seule la canonicalisation des codes réels est ajoutée.
 */
const canonicalStatLanguage = (code: string): string =>
  code && code.trim() !== '' ? normalizeLanguageForDedup(code) : code;

export interface OnlineUserInfo {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  avatar?: string;
  systemLanguage?: string;
  displayName?: string;
}

export interface ConversationStats {
  messagesPerLanguage: Record<string, number>;
  participantCount: number;
  participantsPerLanguage: Record<string, number>;
  onlineUsers: OnlineUserInfo[];
  updatedAt: Date;
}

/** Ce qui se garde une heure : les comptes. Qui est en ligne se relit à chaque lecture. */
type ConversationCounts = Omit<ConversationStats, 'onlineUsers'>;

interface CacheEntry {
  counts: ConversationCounts;
  expiresAt: number;
}

/** La conversation visée, résolue une fois. `global` : ses membres sont tous les comptes actifs. */
interface ResolvedConversation {
  readonly id: string;
  readonly global: boolean;
}

const GLOBAL_IDENTIFIER = 'meeshy';

/** Les membres présents. Une lecture en panne LÈVE : rendue vide, elle se garderait une heure comme « aucun membre ». */
async function liveMembers<Row>(prisma: PrismaClient, conversationId: string, select: Record<string, unknown>): Promise<ReadonlyArray<Row>> {
  const failures: unknown[] = [];
  const { rows } = await scanLiveParticipants<Row>(prisma, conversationId, select, { onError: (error) => { failures.push(error); } });
  if (failures.length > 0) throw failures[0];
  return rows;
}

const countByLanguage = (rows: ReadonlyArray<{ language: string; count: number }>): Record<string, number> =>
  rows.reduce<Record<string, number>>((totals, { language, count }) => {
    // Deux codes bruts (`en`, `en-US`) tombent sur la même clé : leurs comptes s'ajoutent.
    const key = canonicalStatLanguage(language);
    return { ...totals, [key]: (totals[key] || 0) + count };
  }, {});

/**
 * Les statistiques servies à l'ouverture d'une conversation (`conversation:stats`) et dans la réponse d'une édition ou
 * d'une suppression.
 *
 * Rien ne les met à jour à l'envoi (#26466) : le recalcul y coûtait à chaque message un temps proportionnel à TOUS les
 * connectés de la passerelle, et comptait chaque message deux fois.
 */
export class ConversationStatsService {
  private static instance: ConversationStatsService | null = null;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly ttlMs: number;
  private cleanupInterval: ReturnType<typeof setInterval> | null = null;

  private constructor(ttlMs: number = 60 * 60 * 1000) { // 1h par défaut
    this.ttlMs = ttlMs;
    this.startPeriodicCleanup();
  }

  private startPeriodicCleanup(): void {
    this.cleanupInterval = guardedInterval({ name: 'conversation-stats-cache-purge', everyMs: 15 * 60 * 1000, logger: enhancedLogger, run: () => {
      const now = Date.now();
      for (const [key, entry] of this.cache) {
        if (now >= entry.expiresAt) this.cache.delete(key);
      }
    } });
    this.cleanupInterval.unref?.();
  }

  public static getInstance(): ConversationStatsService {
    if (!this.instance) {
      this.instance = new ConversationStatsService();
    }
    return this.instance;
  }

  public async getOrCompute(
    prisma: PrismaClient,
    conversationId: string,
    getConnectedUserIds: () => string[]
  ): Promise<ConversationStats> {
    const conversation = await this.resolveConversation(prisma, conversationId);
    if (!conversation) {
      return { messagesPerLanguage: {}, participantsPerLanguage: {}, participantCount: 0, onlineUsers: [], updatedAt: new Date() };
    }
    const [counts, onlineUsers] = await Promise.all([
      this.countsOf(prisma, conversationId, conversation),
      this.onlineUsersOf(prisma, conversation, getConnectedUserIds()),
    ]);
    return { ...counts, onlineUsers };
  }

  private async resolveConversation(prisma: PrismaClient, conversationId: string): Promise<ResolvedConversation | null> {
    const global = conversationId === GLOBAL_IDENTIFIER;
    const row = await prisma.conversation.findFirst({
      where: global ? { identifier: GLOBAL_IDENTIFIER } : { id: conversationId },
      select: { id: true },
    });
    return row ? { id: row.id, global } : null;
  }

  private async countsOf(prisma: PrismaClient, key: string, conversation: ResolvedConversation): Promise<ConversationCounts> {
    const cached = this.cache.get(key);
    if (cached && Date.now() < cached.expiresAt) return cached.counts;

    const counts = await this.computeCounts(prisma, conversation);
    this.cache.set(key, { counts, expiresAt: Date.now() + this.ttlMs });
    return counts;
  }

  private async computeCounts(prisma: PrismaClient, conversation: ResolvedConversation): Promise<ConversationCounts> {
    const [messages, languages] = await Promise.all([
      prisma.message.groupBy({
        by: ['originalLanguage'],
        where: { conversationId: conversation.id, deletedAt: null },
        _count: { _all: true }
      }).catch(() => []),
      this.memberLanguages(prisma, conversation).catch(() => []),
    ]);
    return {
      messagesPerLanguage: countByLanguage(messages.map((row) => ({ language: row.originalLanguage, count: row._count._all }))),
      participantCount: languages.length,
      participantsPerLanguage: countByLanguage(languages.flatMap((language) => (language === null ? [] : [{ language, count: 1 }]))),
      updatedAt: new Date()
    };
  }

  /** Une entrée par membre présent ; `null` pour un membre sans compte (invité, compte effacé). */
  private async memberLanguages(prisma: PrismaClient, conversation: ResolvedConversation): Promise<Array<string | null>> {
    if (conversation.global) {
      const users = await prisma.user.findMany({ where: { isActive: true }, select: { systemLanguage: true } });
      return users.map((user) => user.systemLanguage);
    }
    const members = await liveMembers<{ user: { systemLanguage: string } | null }>(prisma, conversation.id, {
      user: { select: { systemLanguage: true } }
    });
    return members.map((member) => member.user?.systemLanguage ?? null);
  }

  /** Part des membres de LA conversation, jamais de tous les connectés de la passerelle. */
  private async onlineUsersOf(
    prisma: PrismaClient,
    conversation: ResolvedConversation,
    connectedUserIds: readonly string[]
  ): Promise<OnlineUserInfo[]> {
    if (connectedUserIds.length === 0) return [];
    const connected = new Set(connectedUserIds);
    const online = conversation.global
      ? [...connected]
      : (await liveMembers<{ userId: string | null }>(prisma, conversation.id, { userId: true }).catch(() => []))
          .flatMap(({ userId }) => (userId !== null && connected.has(userId) ? [userId] : []));
    if (online.length === 0) return [];

    const users = await prisma.user.findMany({
      where: { id: { in: online } },
      select: {
        id: true,
        username: true,
        firstName: true,
        lastName: true,
        avatar: true,
        systemLanguage: true,
        displayName: true
      }
    }).catch(() => []);
    return users.map(u => ({
      id: u.id,
      username: u.username,
      firstName: u.firstName,
      lastName: u.lastName,
      avatar: u.avatar || undefined,
      systemLanguage: u.systemLanguage || 'fr',
      displayName: u.displayName || undefined
    }));
  }
}

export const conversationStatsService = ConversationStatsService.getInstance();
