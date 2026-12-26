/**
 * La présence des comptes et des invités : `lastActiveAt`, écrit au plus une fois
 * toutes les 5 secondes par personne (requête API, frappe, lecture) et une fois
 * par minute pour un battement de socket. Les écritures sont détachées : aucune
 * requête ne les attend.
 *
 * UN exemplaire par client Prisma (`statusServiceFor`) : les routes, le temps réel
 * et la page de mesures lisent le même (#26468).
 */

import { PrismaClient } from '@meeshy/shared/prisma/client';
import { logger } from '../utils/logger';
import { getCacheStore, type CacheStore } from './CacheStore';
import { guardedInterval } from '../utils/guarded-timer';
import { SIGNUP_ACTIVE_DAYS_SELECT, SignupActiveDaysRecorder, type SignupActiveDaysRow } from './game/SignupActiveDays';

export interface StatusUpdateMetrics {
  totalRequests: number;
  throttledRequests: number;
  successfulUpdates: number;
  failedUpdates: number;
  cacheSize: number;
  activityUpdates: number;
  /** Toujours 0 : gardé parce que les pages d'administration le lisent. */
  connectionUpdates: number;
}

export class StatusService {
  private activityCache = new Map<string, number>();
  private heartbeatCache = new Map<string, number>(); // throttle pour noteHeartbeat (60s)
  private heartbeatBroadcastCache = new Map<string, number>(); // rediffusion du battement (4 min)

  // Guard contre les race conditions: empêche les updates fire-and-forget après un disconnect
  private disconnectedUsers = new Map<string, number>(); // key -> timestamp disconnect
  private readonly DISCONNECT_GUARD_MAX_AGE_MS = 60000; // 60s avant purge auto

  private cache: CacheStore;

  private readonly ACTIVITY_THROTTLE_MS = 5000; // 5 secondes (activité légère)
  private readonly HEARTBEAT_THROTTLE_MS = 60000; // 1 minute (heartbeat socket)
  // Sous la garde anti-stale de 5 min : un connecté passif reste vert chez ses amis
  // pour un quart des diffusions d'un battement rediffusé chaque minute (#10575).
  private readonly HEARTBEAT_BROADCAST_INTERVAL_MS = 240000;

  // Callback pour broadcaster les changements de présence (set par MeeshySocketIOManager)
  private presenceCallback: ((userId: string, isOnline: boolean, isAnonymous: boolean) => void) | null = null;

  private readonly CACHE_CLEANUP_INTERVAL_MS = 300000; // 5 minutes
  private readonly CACHE_MAX_AGE_MS = 600000; // 10 minutes
  private cleanupInterval: NodeJS.Timeout | null = null;

  // Métriques de performance
  private metrics: StatusUpdateMetrics = {
    totalRequests: 0,
    throttledRequests: 0,
    successfulUpdates: 0,
    failedUpdates: 0,
    cacheSize: 0,
    activityUpdates: 0,
    connectionUpdates: 0
  };

  // Les jours d'activité des trente premiers jours (#20620), gardés au passage de lastActiveAt
  private readonly signupActiveDays: SignupActiveDaysRecorder;

  constructor(private prisma: PrismaClient) {
    this.signupActiveDays = new SignupActiveDaysRecorder(prisma);
    this.cache = getCacheStore();
    this.startCacheCleanup();
    logger.info('✅ StatusService initialisé (activity: 5s, heartbeat: 60s)');
  }

  /**
   * Définir le callback de broadcast pour les changements de présence
   * Appelé par MeeshySocketIOManager après initialisation
   */
  setPresenceCallback(callback: (userId: string, isOnline: boolean, isAnonymous: boolean) => void): void {
    this.presenceCallback = callback;
    logger.info('✅ StatusService: presenceCallback configuré');
  }

  /**
   * Marquer un utilisateur comme déconnecté (empêche les updates fire-and-forget post-disconnect)
   */
  markDisconnected(userId: string, isAnonymous: boolean): void {
    const key = isAnonymous ? `anon_activity_${userId}` : userId;
    this.disconnectedUsers.set(key, Date.now());
    this.activityCache.delete(key);
    this.heartbeatCache.delete(isAnonymous ? `anon_heartbeat_${userId}` : `heartbeat_${userId}`);
    this.heartbeatBroadcastCache.delete(isAnonymous ? `anon_heartbeat_${userId}` : `heartbeat_${userId}`);
  }

  /**
   * Marquer un utilisateur comme connecté (retire le guard de disconnect)
   */
  markConnected(userId: string, isAnonymous: boolean): void {
    this.disconnectedUsers.delete(isAnonymous ? `anon_activity_${userId}` : userId);
  }

  /**
   * Mettre à jour lastActiveAt d'un utilisateur (requête API authentifiée)
   * Throttling: 5 secondes. Une requête reçue APRÈS la fin de la socket est une
   * activité réelle : la garde de déconnexion ne vaut que pour `updateLastSeen`.
   */
  async updateUserLastSeen(userId: string): Promise<void> {
    this.metrics.totalRequests++;

    const now = Date.now();

    // Distributed throttle via Redis NX (works across gateway instances)
    // Falls back to in-memory cache when Redis is unavailable
    const throttleKey = `status:throttle:${userId}`;
    let throttled = false;
    try {
      const redis = this.cache.getNativeClient?.();
      if (redis) {
        // SET NX EX 5 — only succeeds once per 5s window across all instances
        const set = await redis.set(throttleKey, '1', 'EX', 5, 'NX');
        throttled = set === null; // null = key existed → throttle
      } else {
        // Fallback: in-memory throttle
        const lastUpdate = this.activityCache.get(userId) || 0;
        throttled = now - lastUpdate < this.ACTIVITY_THROTTLE_MS;
      }
    } catch {
      // Redis error: fall through to in-memory
      const lastUpdate = this.activityCache.get(userId) || 0;
      throttled = now - lastUpdate < this.ACTIVITY_THROTTLE_MS;
    }

    if (throttled) {
      this.metrics.throttledRequests++;
      return;
    }

    this.activityCache.set(userId, now);
    this.metrics.cacheSize = this.computeCacheSize();

    // Update asynchrone (ne bloque pas la requête)
    this.prisma.user.update({
      where: { id: userId },
      data: { lastActiveAt: new Date() },
      select: SIGNUP_ACTIVE_DAYS_SELECT,
    })
    .then((row) => {
      this.keepSignupActiveDay(userId, row);
      this.metrics.successfulUpdates++;
      this.metrics.activityUpdates++;
      logger.debug(`✓ User ${userId} lastActiveAt updated (activity)`);
    })
    .catch(err => {
      this.metrics.failedUpdates++;
      logger.error(`❌ Failed to update user lastActiveAt (${userId}):`, err);
    });
  }

  /**
   * Mettre à jour lastActiveAt d'un participant anonyme (requête API authentifiée)
   * Throttling: 5 secondes
   */
  async updateAnonymousLastSeen(participantId: string): Promise<void> {
    this.metrics.totalRequests++;

    const cacheKey = `anon_activity_${participantId}`;

    const now = Date.now();
    const lastUpdate = this.activityCache.get(cacheKey) || 0;

    // Throttling: 1 update max toutes les 5 secondes
    if (now - lastUpdate < this.ACTIVITY_THROTTLE_MS) {
      this.metrics.throttledRequests++;
      return;
    }

    this.activityCache.set(cacheKey, now);
    this.metrics.cacheSize = this.computeCacheSize();

    // Update asynchrone (ne bloque pas la requête)
    this.prisma.participant.update({
      where: { id: participantId },
      data: { lastActiveAt: new Date() }
    })
    .then(() => {
      this.metrics.successfulUpdates++;
      this.metrics.activityUpdates++;
      logger.debug(`✓ Anonymous ${participantId} lastActiveAt updated (activity)`);
    })
    .catch(err => {
      this.metrics.failedUpdates++;
      logger.error(`❌ Failed to update anonymous lastActiveAt (${participantId}):`, err);
    });
  }

  /**
   * Rafraîchir lastActiveAt sur heartbeat socket (throttle 60 s) — d'une socket
   * AU PREMIER PLAN seulement (#10575, `AuthHandler.handleEnginePong`).
   * Corollaire de la garde anti-stale 5 min de la règle de présence 1/3/5 : un connecté PASSIF (app ouverte, aucune requête ni
   * événement) ne génère que des heartbeats — sans ce refresh il « disparaît »
   * au bout de 5 min alors qu'il est en ligne. Au plus une écriture DB par
   * minute et par utilisateur ; bypass le throttle activité 5 s via
   * forceUpdateLastSeen (le gate 60 s espace déjà les écritures).
   *
   * Après le write DB, le refresh est broadcast via presenceCallback
   * (USER_STATUS avec lastActiveAt frais) : les viewers DÉJÀ connectés
   * re-reçoivent un timestamp neuf avant l'expiration de leur garde 5 min —
   * sans ce push, seule la DB serait fraîche et le connecté-passif passerait
   * offline chez eux (leur store ne resync que sur focus/online).
   */
  noteHeartbeat(userId: string, isAnonymous: boolean = false): void {
    this.metrics.totalRequests++;

    const guardKey = isAnonymous ? `anon_activity_${userId}` : userId;
    if (this.disconnectedUsers.has(guardKey)) return;

    const cacheKey = isAnonymous ? `anon_heartbeat_${userId}` : `heartbeat_${userId}`;
    const now = Date.now();
    const lastBeat = this.heartbeatCache.get(cacheKey) || 0;
    if (now - lastBeat < this.HEARTBEAT_THROTTLE_MS) {
      this.metrics.throttledRequests++;
      return;
    }

    this.heartbeatCache.set(cacheKey, now);
    this.metrics.cacheSize = this.computeCacheSize();

    this.forceUpdateLastSeen(userId, isAnonymous)
      .then(() => {
        this.metrics.successfulUpdates++;
        this.metrics.activityUpdates++;
        // Une déconnexion arrivée PENDANT l'écriture a déjà diffusé le départ :
        // rediffuser « en ligne » après elle ressusciterait la pastille (#10575).
        if (this.presenceCallback && !this.disconnectedUsers.has(guardKey) && this.claimHeartbeatBroadcast(cacheKey)) {
          this.presenceCallback(userId, true, isAnonymous);
        }
        logger.debug(`✓ ${isAnonymous ? 'Anonymous' : 'User'} ${userId} lastActiveAt updated (heartbeat)`);
      })
      .catch(err => {
        this.metrics.failedUpdates++;
        logger.error(`❌ Failed to update lastActiveAt on heartbeat (${userId}):`, err);
      });
  }

  private claimHeartbeatBroadcast(cacheKey: string): boolean {
    const now = Date.now();
    if (now - (this.heartbeatBroadcastCache.get(cacheKey) ?? 0) < this.HEARTBEAT_BROADCAST_INTERVAL_MS) return false;
    this.heartbeatBroadcastCache.set(cacheKey, now);
    return true;
  }

  /**
   * Taille totale des caches de throttling en mémoire.
   *
   * Source unique du calcul de `metrics.cacheSize`, y compris dans `resetMetrics`.
   */
  private computeCacheSize(): number {
    return this.activityCache.size + this.heartbeatCache.size;
  }

  /**
   * Mettre à jour lastActiveAt depuis un événement de SOCKET (typing, message)
   * Un événement encore en vol quand la dernière socket est partie n'écrit rien :
   * il ferait revenir en ligne quelqu'un dont le départ vient d'être annoncé.
   */
  async updateLastSeen(userId: string, isAnonymous: boolean = false): Promise<void> {
    if (this.disconnectedUsers.has(isAnonymous ? `anon_activity_${userId}` : userId)) {
      this.metrics.totalRequests++;
      return;
    }
    if (isAnonymous) {
      await this.updateAnonymousLastSeen(userId);
    } else {
      await this.updateUserLastSeen(userId);
    }
  }

  /**
   * Démarrer le nettoyage périodique du cache
   */
  private startCacheCleanup(): void {
    this.cleanupInterval = guardedInterval({ name: 'status-cache-cleanup', everyMs: this.CACHE_CLEANUP_INTERVAL_MS, logger, run: () => {
      this.clearOldCacheEntries();
    } });
    this.cleanupInterval.unref?.();

    logger.info(`🧹 Cache cleanup démarré (intervalle: ${this.CACHE_CLEANUP_INTERVAL_MS}ms)`);
  }

  /**
   * Nettoyer les entrées obsolètes du cache (éviter fuite mémoire)
   */
  clearOldCacheEntries(): void {
    const now = Date.now();
    let deletedCount = 0;

    // Nettoyer le cache d'activité
    for (const [key, timestamp] of this.activityCache.entries()) {
      if (now - timestamp > this.CACHE_MAX_AGE_MS) {
        this.activityCache.delete(key);
        deletedCount++;
      }
    }

    // Nettoyer le cache heartbeat
    for (const [key, timestamp] of this.heartbeatCache.entries()) {
      if (now - timestamp > this.CACHE_MAX_AGE_MS) {
        this.heartbeatCache.delete(key);
        deletedCount++;
      }
    }

    for (const [key, timestamp] of this.heartbeatBroadcastCache.entries()) {
      if (now - timestamp > this.CACHE_MAX_AGE_MS) {
        this.heartbeatBroadcastCache.delete(key);
        deletedCount++;
      }
    }

    // Purger les entries disconnectedUsers de plus de 60s (évite fuite mémoire)
    for (const [key, timestamp] of this.disconnectedUsers.entries()) {
      if (now - timestamp > this.DISCONNECT_GUARD_MAX_AGE_MS) {
        this.disconnectedUsers.delete(key);
        deletedCount++;
      }
    }

    this.metrics.cacheSize = this.computeCacheSize();

    if (deletedCount > 0) {
      logger.debug(`🧹 Cache cleanup: ${deletedCount} entrées supprimées (taille: ${this.metrics.cacheSize})`);
    }
  }

  /**
   * Forcer un update immédiat de lastActiveAt (bypass throttling)
   * Utile pour Socket.IO connect/disconnect
   */
  async forceUpdateLastSeen(userId: string, isAnonymous: boolean = false): Promise<void> {
    const cacheKey = isAnonymous ? `anon_activity_${userId}` : userId;
    this.activityCache.set(cacheKey, Date.now());

    if (isAnonymous) {
      await this.prisma.participant.update({
        where: { id: userId },
        data: { lastActiveAt: new Date() }
      });
    } else {
      const row = await this.prisma.user.update({
        where: { id: userId },
        data: { lastActiveAt: new Date() },
        select: SIGNUP_ACTIVE_DAYS_SELECT,
      });
      this.keepSignupActiveDay(userId, row);
    }
  }

  /**
   * Garde le jour d'activité d'un compte dans ses trente premiers jours (#20620), depuis la ligne que la mise à jour
   * de lastActiveAt vient de rendre : aucune lecture de plus. Détachée — la présence ne l'attend jamais — et gardée :
   * un échec n'est jamais celui de la présence.
   */
  private keepSignupActiveDay(userId: string, row: SignupActiveDaysRow | null | undefined): void {
    this.signupActiveDays.observe(userId, row).catch(/* istanbul ignore next -- observe ne lève pas */ () => {});
  }

  /**
   * Obtenir les métriques de performance
   */
  getMetrics(): StatusUpdateMetrics {
    return { ...this.metrics };
  }

  /**
   * Réinitialiser les métriques
   */
  resetMetrics(): void {
    this.metrics = {
      totalRequests: 0,
      throttledRequests: 0,
      successfulUpdates: 0,
      failedUpdates: 0,
      cacheSize: this.computeCacheSize(),
      activityUpdates: 0,
      connectionUpdates: 0
    };
    logger.info('📊 Métriques StatusService réinitialisées');
  }

  /**
   * Arrêter le service proprement
   */
  shutdown(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }

    this.activityCache.clear();
    this.heartbeatCache.clear();
    this.heartbeatBroadcastCache.clear();
    this.disconnectedUsers.clear();
    logger.info('🛑 StatusService arrêté');
  }
}

const servicesByClient = new WeakMap<object, StatusService>();

/** L'exemplaire unique du processus : un second aurait ses propres freins et ses propres mesures. */
export function statusServiceFor(prisma: PrismaClient): StatusService {
  const existing = servicesByClient.get(prisma);
  if (existing) return existing;
  const created = new StatusService(prisma);
  servicesByClient.set(prisma, created);
  return created;
}
