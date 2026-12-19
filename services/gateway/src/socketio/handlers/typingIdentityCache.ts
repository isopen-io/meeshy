import { PrismaClient } from '@meeshy/shared/prisma/client';
import { BoundedTtlCache } from '../../utils/bounded-cache.js';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'TypingIdentityCache' });

/** Une frappe ne paie pas une lecture par événement : soixante secondes suffisent. */
const IDENTITY_CACHE_TTL_MS = 60_000;
const IDENTITY_CACHE_MAX_SIZE = 5_000;

type CachedIdentity = { username: string; displayName: string };

/** Ce que la pastille « écrit… » porte : un handle, et un nom à afficher. */
export type TypingIdentity = { readonly username: string; readonly displayName: string };

/**
 * SOUS QUEL NOM AFFICHE-T-ON LA PERSONNE QUI ÉCRIT ? (#24542)
 *
 * Extrait de `StatusHandler`, qui était à dix lignes de son plafond — *« on
 * extrait d'abord, on ajoute ensuite »* — et sur le candidat que le cycle 305
 * avait nommé en livrant #23990. L'unité ne répond qu'à cette question, et elle
 * n'a rien à voir avec les verbes de frappe ni avec leur ordre : ce sont
 * `typingVerbQueue.ts` et `typingAnnounceThrottle.ts` qui portent ceux-là.
 *
 * ─── LES TROIS DÉCISIONS QUI LA DÉFINISSENT, et qui vivent donc ici ──────────
 *
 * 1. **Deux TABLES, parce qu'il y a deux sortes de frappeurs.** Un inscrit se
 *    lit dans `User` et porte un handle ; un participant anonyme se lit dans
 *    `Participant` et n'en a PAS — son `username` retombe donc sur son nom
 *    d'affichage, parce que la charge de `typing:start` déclare les deux champs
 *    et qu'un client les rend tous les deux.
 * 2. **La clé porte son ESPACE DE NOMS** (`user:` / `anon:`). Les deux tables
 *    ont des identifiants de même forme (ObjectId 24 hex) et rien n'interdit
 *    qu'une ligne `Participant` partage l'identifiant d'une ligne `User` : sans
 *    préfixe, une entrée répondrait à la question de l'autre. C'est aussi
 *    pourquoi `invalidate` efface les DEUX — l'appelant d'une invalidation
 *    connaît un compte, pas la sorte sous laquelle il a été mis en cache.
 * 3. **L'ordre du nom d'affichage** : `displayName` explicite, puis
 *    « Prénom Nom », puis le handle. Le dernier repli n'existe pas pour un
 *    anonyme, dont le nom d'affichage est la seule chose qu'on ait.
 *
 * ─── CE QUI N'Y EST PAS, ET POURQUOI ────────────────────────────────────────
 *
 * La MINUTERIE de ménage reste chez le handler : elle sert aussi
 * l'étranglement de l'annonce, et la déplacer ferait de l'une des deux unités
 * la propriétaire de l'éviction d'un cache dont elle ne sait rien (#23991, qui
 * a mesuré cette même prémisse fausse sur l'autre moitié). L'unité n'expose donc
 * que le geste, `evictExpired`, jamais son horloge.
 *
 * Une lecture qui ne trouve RIEN rend `null` et ne met rien en cache : la
 * frappe est alors tue, et un compte qui apparaît une seconde plus tard ne reste
 * pas muet une minute.
 */
export class TypingIdentityCache {
  private readonly cache = new BoundedTtlCache<string, CachedIdentity>({
    maxSize: IDENTITY_CACHE_MAX_SIZE,
    ttlMs: IDENTITY_CACHE_TTL_MS,
  });

  constructor(private readonly prisma: PrismaClient) {}

  async resolve(userId: string, isAnonymous: boolean): Promise<TypingIdentity | null> {
    const cacheKey = `${isAnonymous ? 'anon' : 'user'}:${userId}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return { username: cached.username, displayName: cached.displayName };
    }

    const identity = isAnonymous
      ? await this._resolveAnonymous(userId)
      : await this._resolveRegistered(userId);
    if (!identity) return null;

    this.cache.set(cacheKey, { username: identity.username, displayName: identity.displayName });
    return identity;
  }

  /** Les deux espaces de noms, parce qu'un appelant connaît un compte, pas sa sorte. */
  invalidate(userId: string): void {
    this.cache.delete(`user:${userId}`);
    this.cache.delete(`anon:${userId}`);
  }

  evictExpired(): void {
    this.cache.evictExpired();
  }

  /**
   * Combien d'entrées la carte OCCUPE — y compris périmées-non-encore-balayées.
   *
   * Diagnostic, au même titre que `SocketRateLimiter.getTrackedCount`, et la
   * SEULE observation possible de l'éviction périodique : `BoundedTtlCache.set`
   * balaie DÉJÀ les périmées quand il insère à capacité, si bien qu'aucune
   * réponse servie ne distingue un balayage joué d'un balayage sauté. Ce que
   * `evictExpired` rend n'est pas une fraîcheur, c'est de la MÉMOIRE — donc un
   * témoin qui n'interroge que des réponses ne peut pas tomber.
   */
  get size(): number {
    return this.cache.size;
  }

  private async _resolveAnonymous(participantId: string): Promise<TypingIdentity | null> {
    const participant = await this.prisma.participant.findUnique({
      where: { id: participantId },
      select: { id: true, displayName: true, nickname: true },
    });

    if (!participant) {
      logger.warn('typing — anonymous participant not found', { participantId });
      return null;
    }

    const displayName = participant.nickname || participant.displayName;
    return { username: displayName, displayName };
  }

  private async _resolveRegistered(userId: string): Promise<TypingIdentity | null> {
    const dbUser = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, firstName: true, lastName: true, displayName: true },
    });

    if (!dbUser) {
      logger.warn('typing — registered user not found', { userId });
      return null;
    }

    const displayName =
      dbUser.displayName ||
      `${dbUser.firstName || ''} ${dbUser.lastName || ''}`.trim() ||
      dbUser.username;
    return { username: dbUser.username, displayName };
  }
}
