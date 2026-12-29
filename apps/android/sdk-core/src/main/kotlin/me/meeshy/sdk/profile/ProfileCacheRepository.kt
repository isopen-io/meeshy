package me.meeshy.sdk.profile

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import me.meeshy.core.database.dao.KeyedJsonCacheDao
import me.meeshy.sdk.cache.KeyedJsonCache
import me.meeshy.sdk.cache.KeyedJsonDocument
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.UserUpdatedEvent
import me.meeshy.sdk.model.profile.ProfileSheetUser
import me.meeshy.sdk.model.profile.repainted
import me.meeshy.sdk.user.PublicIdentity

/**
 * Le cache disque des fiches (`profile_card:*`), clé par identifiant ET par pseudo : ouvrir
 * `@pseudo` puis l'id (ou l'inverse) retombe sur la même fiche. Une charge illisible est un manque
 * de cache, jamais un plantage ; toute écriture est idempotente (même clé, même ligne).
 *
 * #13781 — le cache ne garde ni ne restitue la présence (`isOnline`, `lastActiveAt`) : le serveur peut
 * la retirer (ami retiré, activité masquée) sans qu'aucune page ne le dise, et une date rangée hors
 * ligne se lirait « il y a 3 h » indéfiniment. Elle ne vient que de la réponse fraîche de la fiche.
 * Retirée à l'ÉCRITURE (aucune seconde mémoire sans borne) ET à la LECTURE (une ligne écrite avant ce
 * correctif la porte encore).
 */
@Singleton
class ProfileCacheRepository(private val cache: KeyedJsonCache) {

    @Inject
    constructor(dao: KeyedJsonCacheDao, fence: AccountFence) : this(KeyedJsonCache(dao, fence = fence))

    /** Le compte auquel appartient une requête qui part MAINTENANT (#13560) ; `null` sans garde. */
    suspend fun ticket(): AccountTicket? = cache.ticket()

    /** La fiche gardée sous [key] (id ou pseudo), `null` à froid ou si la charge ne se lit plus. */
    suspend fun cachedProfile(key: String): MeeshyUser? =
        cache.get(NAMESPACE, normalize(key), MeeshyUser.serializer())?.value?.withoutServedPresence()

    /** Range [user] sous son id, son pseudo et la clé [lookupKey] avec laquelle on l'a demandé. */
    suspend fun store(user: MeeshyUser, lookupKey: String, ticket: AccountTicket?) {
        val kept = user.withoutServedPresence()
        keysOf(user, lookupKey).forEach { cache.put(NAMESPACE, it, kept, MeeshyUser.serializer(), ticket) }
    }

    /** Ce qu'une vignette montre de [userId], et depuis quand : la fiche gardée, à défaut l'identité de [storeIdentity]. */
    suspend fun cachedIdentity(userId: String): KeyedJsonDocument<MeeshyUser>? =
        (cache.get(NAMESPACE, normalize(userId), MeeshyUser.serializer())
            ?: cache.get(IDENTITY_NAMESPACE, normalize(userId), MeeshyUser.serializer()))
            ?.let { it.copy(value = it.value.withoutServedPresence()) }

    /**
     * Range une identité lue seule (#26655). Une fiche déjà gardée en reprend le nom et les images, le reste (bio, compteurs)
     * intact ; sans fiche, l'identité reste À PART : lue comme une fiche, elle la montrerait vide.
     */
    suspend fun storeIdentity(user: MeeshyUser, ticket: AccountTicket?) {
        val card = cachedProfile(user.id)
        if (card != null) {
            store(PublicIdentity.onto(card, user), user.id, ticket)
        } else {
            cache.put(IDENTITY_NAMESPACE, normalize(user.id), user.withoutServedPresence(), MeeshyUser.serializer(), ticket)
        }
    }

    /** Une fiche qui n'est plus servie (bloqué par la cible) ne laisse aucune ligne, sous aucune clé. */
    suspend fun purge(user: ProfileSheetUser, lookupKey: String) {
        listOfNotNull(user.userId, user.username, lookupKey)
            .map(::normalize)
            .distinct()
            .forEach { clearKey(it) }
    }

    suspend fun purge(user: MeeshyUser, lookupKey: String) {
        keysOf(user, lookupKey).forEach { clearKey(it) }
    }

    private suspend fun clearKey(key: String) {
        cache.clear(NAMESPACE, key)
        cache.clear(IDENTITY_NAMESPACE, key)
    }

    /** `user:updated` : repeint chaque ligne de ce compte sans toucher à l'instant de lecture. */
    suspend fun repaint(event: UserUpdatedEvent): Int =
        try {
            cache.updateAll(NAMESPACE, MeeshyUser.serializer()) { event.repainted(it) } +
                cache.updateAll(IDENTITY_NAMESPACE, MeeshyUser.serializer()) { event.repainted(it) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            0
        }

    suspend fun clearAll() {
        cache.clearNamespace(NAMESPACE)
        cache.clearNamespace(IDENTITY_NAMESPACE)
    }

    private fun keysOf(user: MeeshyUser, lookupKey: String): List<String> =
        listOf(user.id, user.username, lookupKey).filter { it.isNotBlank() }.map(::normalize).distinct()

    private fun MeeshyUser.withoutServedPresence(): MeeshyUser =
        if (isOnline == null && lastActiveAt == null) this else copy(isOnline = null, lastActiveAt = null)

    private fun normalize(key: String): String =
        if (ProfileSheetUser.from(key).userId != null) key else key.removePrefix("@").lowercase()

    companion object {
        const val NAMESPACE: String = "profile_card"
        const val IDENTITY_NAMESPACE: String = "profile_identity"
    }
}
