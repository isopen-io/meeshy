import { PrismaClient } from '@meeshy/shared/prisma/client';
import { normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import { guardedInterval } from '../utils/guarded-timer';
import { enhancedLogger } from '../utils/logger-enhanced';
import {
  applyPersonalHistoryHiding,
  hidingFingerprint,
  NO_PERSONAL_HIDING,
  type PersonalHistoryHiding,
} from './personalHistoryFilter';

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

interface CacheEntry {
  stats: ConversationStats;
  expiresAt: number;
}

interface WindowedLanguageEntry {
  counts: Promise<Record<string, number>>;
  expiresAt: number;
}

export class ConversationStatsService {
  private static instance: ConversationStatsService | null = null;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly ttlMs: number;
  private cleanupInterval: ReturnType<typeof setInterval> | null = null;
  private readonly updateLocks = new Map<string, Promise<void>>();
  /**
   * Les agrégats `messagesPerLanguage` FENÊTRÉS (#19573), `conversationId` puis
   * clé de fenêtre (plancher + masquage personnel). Un lecteur planchéisé — tout
   * membre ordinaire du salon global — les demandait à chaque jonction par un
   * `groupBy` : sans cache, la limite par compte bornait chaque compte, pas
   * l'ensemble. La clé EST la fenêtre, donc un agrégat ne sert jamais une autre ;
   * le seau est borné, de courte durée, et `invalidate` / chaque nouveau message
   * le vident.
   */
  private readonly windowedLanguageCache = new Map<string, Map<string, WindowedLanguageEntry>>();
  private readonly windowedTtlMs = 60 * 1000;
  private readonly maxWindowsPerConversation = 32;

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
      for (const [conversationId, bucket] of this.windowedLanguageCache) {
        for (const [windowKey, entry] of bucket) {
          if (now >= entry.expiresAt) bucket.delete(windowKey);
        }
        if (bucket.size === 0) this.windowedLanguageCache.delete(conversationId);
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

  public getActiveConversationIds(): string[] {
    return Array.from(this.cache.keys()).filter((id) => {
      const entry = this.cache.get(id)!;
      return Date.now() < entry.expiresAt;
    });
  }

  public invalidate(conversationId: string): void {
    this.cache.delete(conversationId);
    this.windowedLanguageCache.delete(conversationId);
  }

  private isValid(entry?: CacheEntry | null): entry is CacheEntry {
    return !!entry && Date.now() < entry.expiresAt;
  }

  public async getOrCompute(
    prisma: PrismaClient,
    conversationId: string,
    getConnectedUserIds: () => string[]
  ): Promise<ConversationStats> {
    const existing = this.cache.get(conversationId);
    if (this.isValid(existing)) {
      return existing!.stats;
    }

    const stats = await this.computeStats(prisma, conversationId, getConnectedUserIds);
    this.cache.set(conversationId, {
      stats,
      expiresAt: Date.now() + this.ttlMs
    });
    return stats;
  }

  /**
   * `messagesPerLanguage` sur la FENÊTRE d'un lecteur à plancher (#19573) —
   * jamais celui de toute la vie de la conversation, que `getOrCompute` partage
   * entre tous.
   *
   * La borne part dans la REQUÊTE (`createdAt.gte`), et le masquage personnel du
   * lecteur la resserre encore, comme sur la route REST. Elle n'ÉCRIT rien dans
   * le cache partagé : un compteur de fenêtre servi à tous est le défaut qu'on
   * corrige. Et elle n'avale aucune erreur — le recalcul nominal peut dégrader
   * en `[]` parce qu'il sert un agrégat de confort, celui-ci est une garde de
   * confidentialité qui échoue en n'émettant rien.
   */
  public async messagesPerLanguageUnderFloor(
    prisma: PrismaClient,
    conversationId: string,
    floor: Date,
    hiding: PersonalHistoryHiding = NO_PERSONAL_HIDING,
  ): Promise<Record<string, number>> {
    const windowKey = `${floor.toISOString()}|${hidingFingerprint(hiding)}`;
    const bucket = this.windowedLanguageCache.get(conversationId);
    const cached = bucket?.get(windowKey);
    if (cached && Date.now() < cached.expiresAt) return cached.counts;

    const counts = this.countLanguagesInWindow(prisma, conversationId, floor, hiding);
    const target = bucket ?? new Map<string, WindowedLanguageEntry>();
    if (!target.has(windowKey) && target.size >= this.maxWindowsPerConversation) {
      const oldest = target.keys().next();
      if (!oldest.done) target.delete(oldest.value);
    }
    target.set(windowKey, { counts, expiresAt: Date.now() + this.windowedTtlMs });
    this.windowedLanguageCache.set(conversationId, target);
    // Une erreur n'est jamais gardée : la prochaine jonction relit.
    counts.catch(() => {
      if (target.get(windowKey)?.counts === counts) target.delete(windowKey);
    });
    return counts;
  }

  private async countLanguagesInWindow(
    prisma: PrismaClient,
    conversationId: string,
    floor: Date,
    hiding: PersonalHistoryHiding,
  ): Promise<Record<string, number>> {
    const rows = await prisma.message.groupBy({
      by: ['originalLanguage'],
      where: applyPersonalHistoryHiding({ conversationId, deletedAt: null, createdAt: { gte: floor } }, hiding),
      _count: { _all: true },
    });

    const messagesPerLanguage: Record<string, number> = {};
    for (const row of rows) {
      const lang = canonicalStatLanguage(row.originalLanguage);
      messagesPerLanguage[lang] = (messagesPerLanguage[lang] || 0) + row._count._all;
    }
    return messagesPerLanguage;
  }

  public async updateOnNewMessage(
    prisma: PrismaClient,
    conversationId: string,
    messageLanguage: string,
    getConnectedUserIds: () => string[]
  ): Promise<ConversationStats> {
    // Serialized per conversationId: two messages landing back-to-back in the
    // same conversation must not both read the pre-increment snapshot across
    // the `await computeOnlineUsers` below, which would drop one increment.
    return this.withConversationLock(conversationId, async () => {
      this.windowedLanguageCache.delete(conversationId);
      const existing = this.cache.get(conversationId);
      if (!this.isValid(existing)) {
        // Recompute from DB if not present/expired
        return await this.getOrCompute(prisma, conversationId, getConnectedUserIds);
      }

      // Incremental update on message language count
      const stats = { ...existing!.stats };
      stats.messagesPerLanguage = { ...stats.messagesPerLanguage };
      const incLang = canonicalStatLanguage(messageLanguage);
      stats.messagesPerLanguage[incLang] = (stats.messagesPerLanguage[incLang] || 0) + 1;

      // Refresh online users snapshot quickly (cheap intersection)
      stats.onlineUsers = await this.computeOnlineUsers(prisma, conversationId, getConnectedUserIds());
      stats.updatedAt = new Date();

      this.cache.set(conversationId, {
        stats,
        expiresAt: Date.now() + this.ttlMs
      });
      return stats;
    });
  }

  /**
   * Chains `fn` after any in-flight update for the same key so concurrent
   * callers never interleave a read-modify-write on the same cache entry.
   * Self-cleaning: the lock entry is removed once its chain drains, so
   * `updateLocks` only holds entries for conversations with an update
   * in flight (bounded by concurrency, not by total conversations ever seen).
   */
  private async withConversationLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.updateLocks.get(key) ?? Promise.resolve();
    const result = previous.then(fn, fn);
    const settled = result.then(
      () => undefined,
      () => undefined
    );
    this.updateLocks.set(key, settled);
    settled.finally(() => {
      if (this.updateLocks.get(key) === settled) {
        this.updateLocks.delete(key);
      }
    });
    return result;
  }

  public async recompute(
    prisma: PrismaClient,
    conversationId: string,
    getConnectedUserIds: () => string[]
  ): Promise<ConversationStats> {
    const stats = await this.computeStats(prisma, conversationId, getConnectedUserIds);
    this.cache.set(conversationId, { stats, expiresAt: Date.now() + this.ttlMs });
    return stats;
  }

  private async computeStats(
    prisma: PrismaClient,
    conversationId: string,
    getConnectedUserIds: () => string[]
  ): Promise<ConversationStats> {
    // Résoudre l'ID réel de la conversation si c'est un identifiant
    let realConversationId = conversationId;
    let isGlobalConversation = false;
    
    if (conversationId === "meeshy") {
      const globalConversation = await prisma.conversation.findFirst({
        where: { identifier: "meeshy" }
      });
      
      if (globalConversation) {
        realConversationId = globalConversation.id;
        isGlobalConversation = true;
      } else {
        // Si la conversation globale n'existe pas, retourner des stats vides
        return {
          messagesPerLanguage: {},
          participantsPerLanguage: {},
          participantCount: 0,
          onlineUsers: [],
          updatedAt: new Date()
        };
      }
    } else {
      // Vérifier si c'est une conversation normale
      const conversation = await prisma.conversation.findFirst({
        where: { id: conversationId }
      });
      
      if (!conversation) {
        return {
          messagesPerLanguage: {},
          participantsPerLanguage: {},
          participantCount: 0,
          onlineUsers: [],
          updatedAt: new Date()
        };
      }
    }

    // Messages per language
    const messagesAgg = await prisma.message.groupBy({
      by: ['originalLanguage'],
      where: { conversationId: realConversationId, deletedAt: null },
      _count: { _all: true }
    }).catch(() => [] as any[]);

    const messagesPerLanguage: Record<string, number> = {};
    for (const row of messagesAgg) {
      // Somme (jamais assignation) : deux codes bruts distincts — `'en'` et
      // `'en-US'` — canonicalisent vers la même clé, leurs comptes doivent
      // fusionner, pas s'écraser l'un l'autre.
      const lang = canonicalStatLanguage(row.originalLanguage);
      messagesPerLanguage[lang] = (messagesPerLanguage[lang] || 0) + row._count._all;
    }

    // Participants and participants per language
    let participantCount = 0;
    const participantsPerLanguage: Record<string, number> = {};
    
    if (isGlobalConversation) {
      const users = await prisma.user.findMany({
        where: { isActive: true },
        select: { id: true, systemLanguage: true }
      }).catch(() => []);
      participantCount = users.length;
      for (const u of users) {
        const lang = canonicalStatLanguage(u.systemLanguage);
        participantsPerLanguage[lang] = (participantsPerLanguage[lang] || 0) + 1;
      }
    } else {
      const members = await prisma.participant.findMany({
        where: {
          conversationId: realConversationId,
          isActive: true,
          // Note: userId is required field, no need to filter nulls
        },
        select: { user: { select: { id: true, systemLanguage: true } } }
      }).catch(() => [] as any[]);
      participantCount = members.length;
      for (const m of members) {
        // Sécurité supplémentaire si user est null
        if (m.user) {
          const lang = canonicalStatLanguage(m.user.systemLanguage);
          participantsPerLanguage[lang] = (participantsPerLanguage[lang] || 0) + 1;
        }
      }
    }

    // Online users snapshot. Pass the RAW identifier (not realConversationId): computeOnlineUsers
    // re-derives the global flag by comparing its argument to the "meeshy" literal, and the global
    // roster is read from `User`, not from Participant rows (the gate does read those, by ObjectId) —
    // handing it the resolved ObjectId sends it down the participant-filter branch, which finds
    // nothing and yields []. Mirrors updateOnNewMessage.
    const onlineUsers = await this.computeOnlineUsers(prisma, conversationId, getConnectedUserIds());

    return {
      messagesPerLanguage,
      participantCount,
      participantsPerLanguage,
      onlineUsers,
      updatedAt: new Date()
    };
  }

  private async computeOnlineUsers(
    prisma: PrismaClient,
    conversationId: string,
    connectedUserIds: string[]
  ): Promise<OnlineUserInfo[]> {
    if (connectedUserIds.length === 0) return [];

    let allowedIds: string[] = connectedUserIds;
    
    // Résoudre l'ID réel de la conversation si c'est un identifiant
    let realConversationId = conversationId;
    let isGlobalConversation = false;
    
    if (conversationId === "meeshy") {
      const globalConversation = await prisma.conversation.findFirst({
        where: { identifier: "meeshy" }
      });
      
      if (globalConversation) {
        realConversationId = globalConversation.id;
        isGlobalConversation = true;
      } else {
        return []; // Conversation globale n'existe pas
      }
    } else {
      // Vérifier si c'est une conversation normale
      const conversation = await prisma.conversation.findFirst({
        where: { id: conversationId },
        select: { id: true }
      });

      if (!conversation) {
        return []; // Conversation n'existe pas
      }
    }
    
    if (!isGlobalConversation) {
      const members = await prisma.participant.findMany({
        where: { conversationId: realConversationId, isActive: true, userId: { in: connectedUserIds } },
        select: { userId: true }
      }).catch(() => [] as any[]);
      allowedIds = members.map((m: any) => m.userId);
      if (allowedIds.length === 0) return [];
    }

    const users = await prisma.user.findMany({
      where: { id: { in: allowedIds } },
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


