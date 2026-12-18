package me.meeshy.sdk.packs

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import me.meeshy.core.database.dao.KeyedJsonCacheDao
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CachePolicy
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.KeyedJsonCache
import me.meeshy.sdk.cache.SystemCacheClock
import me.meeshy.sdk.cache.cacheFirstFlowOf
import me.meeshy.sdk.model.appearance.AppearancePackDomain
import me.meeshy.sdk.model.pack.PackDomain
import me.meeshy.sdk.model.packs.PackInstallationUpdatedEvent
import me.meeshy.sdk.model.packs.PackPublisherPage
import me.meeshy.sdk.model.packs.PackPurchaseRefusal
import me.meeshy.sdk.model.packs.PackShopResponse
import me.meeshy.sdk.model.packs.PublisherShopsResponse
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.PackApi
import me.meeshy.sdk.net.api.PackPublisherApi
import me.meeshy.sdk.net.api.shop
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.pack.PackTransport
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.sticker.StickerPackStore

/** Le sort d'un Télécharger / Supprimer : l'état que le serveur a confirmé, ou son refus. */
sealed interface PublisherInstallOutcome {
    data class Done(val installed: Boolean) : PublisherInstallOutcome
    data class Refused(val refusal: PackPurchaseRefusal) : PublisherInstallOutcome
}

/** Ce que le reste de l'app doit apprendre d'un pack installé ou retiré depuis la boutique d'un créateur. */
fun interface PublisherInstallListener {
    suspend fun installed(domain: PackDomain, slug: String, installed: Boolean)
}

/**
 * **Les boutiques d'un créateur** (`GET /publishers/:slug/shops`, #24020) — stickers, décorations, achievements, chaque
 * pack avec ses exemples — et sa page (`GET /publishers/:slug/page`).
 *
 * **Cache d'abord, par compte et par créateur** : la dernière réponse se repeint aussitôt, la relecture la remplace ;
 * jamais de lignes fantômes sur un cache non vide, et une panne n'efface rien. **Un ancien serveur** (404 sans le code
 * `PUBLISHER_NOT_FOUND`) est relu par la vitrine unique filtrée par l'éditeur ; un créateur inconnu ne fabrique rien.
 *
 * Télécharger / Supprimer passent par les routes de domaine habituelles ([PackTransport] : `/sticker-packs` pour les
 * stickers, `/packs/<domaine>` pour le reste). Le cache ne reçoit que la réponse du serveur, puis [listener] la
 * propage (la feuille de stickers, la vitrine unique et le profil).
 */
@Singleton
class PublisherShopsRepository(
    private val api: PackPublisherApi,
    private val packs: PackApi,
    private val transport: PackTransport,
    private val cache: KeyedJsonCache,
    private val clock: CacheClock,
    private val listener: PublisherInstallListener,
) : PerAccountCache {

    @Inject
    constructor(
        api: PackPublisherApi,
        packs: PackApi,
        transport: PackTransport,
        dao: KeyedJsonCacheDao,
        fence: AccountFence,
        listener: PublisherInstallListener,
    ) : this(api, packs, transport, KeyedJsonCache(dao, fence = fence), SystemCacheClock, listener)

    fun shops(slug: String, onSyncError: (Throwable) -> Unit = {}): Flow<CacheResult<PublisherShopsResponse>> = cacheFirstFlowOf(
        policy = POLICY,
        snapshots = cache.observeSnapshot(NAMESPACE, slug, PublisherShopsResponse.serializer()),
        revalidate = { refresh(slug) },
        clock = clock,
        onRevalidateError = onSyncError,
    )

    suspend fun refresh(slug: String) {
        val ticket = cache.ticket()
        cache.put(NAMESPACE, slug, fetch(slug), PublisherShopsResponse.serializer(), ticket)
    }

    /** La page du créateur ; `null` si la passerelle ne la sert pas (la fiche garde l'identité que portent ses boutiques). */
    suspend fun page(slug: String): PackPublisherPage? =
        (apiCall { api.page(slug) } as? NetworkResult.Success)?.data

    /** Télécharger ([installed] vrai) ou Supprimer un pack : le serveur tranche, le cache ne reçoit que sa réponse. */
    suspend fun setInstalled(publisher: String, domain: PackDomain, slug: String, installed: Boolean): PublisherInstallOutcome {
        if (!domain.isRoutable) return PublisherInstallOutcome.Refused(PackPurchaseRefusal.UNREAD)
        val ticket = cache.ticket()
        return when (val result = transport.setInstalled(domain, slug, installed)) {
            is NetworkResult.Success -> {
                val confirmed = ((result.data as? JsonObject)?.get("installed") as? JsonPrimitive)?.booleanOrNull ?: installed
                cache.update(NAMESPACE, publisher, PublisherShopsResponse.serializer(), ticket) {
                    it.installSettled(domain.wire.orEmpty(), slug, confirmed)
                }
                listener.installed(domain, slug, confirmed)
                PublisherInstallOutcome.Done(confirmed)
            }
            is NetworkResult.Failure ->
                PublisherInstallOutcome.Refused(PackPurchaseRefusal.of(result.error.httpStatus, result.error.code))
        }
    }

    /** `pack:installation-updated` (ici ou sur un autre appareil) : chaque boutique de créateur en cache le reprend. */
    suspend fun onInstallationUpdated(event: PackInstallationUpdatedEvent) {
        cache.updateAll(NAMESPACE, PublisherShopsResponse.serializer()) { shops ->
            val known = shops.shops.any { section -> section.packs.any { it.domain == event.domain && it.slug == event.slug } }
            if (known) shops.installSettled(event.domain, event.slug, event.installed) else null
        }
    }

    override suspend fun clear() {
        cache.clearNamespace(NAMESPACE)
    }

    private suspend fun fetch(slug: String): PublisherShopsResponse =
        when (val result = apiCall { api.shops(slug) }) {
            is NetworkResult.Success -> result.data
            is NetworkResult.Failure -> when {
                result.error.httpStatus != NOT_FOUND -> throw PublisherShopsUnavailableException(result.error.httpStatus)
                result.error.code == PUBLISHER_NOT_FOUND -> throw PublisherShopsUnavailableException(NOT_FOUND)
                else -> fromShowcase(slug)
            }
        }

    /** Le repli d'un ancien serveur : la vitrine unique, filtrée par l'éditeur. */
    private suspend fun fromShowcase(slug: String): PublisherShopsResponse =
        when (val result = apiCall { packs.shop(DECORATION_DOMAINS) }) {
            is NetworkResult.Success -> PublisherShopsResponse.fromShop(slug, result.data)
                ?: throw PublisherShopsUnavailableException(NOT_FOUND)
            is NetworkResult.Failure -> throw PublisherShopsUnavailableException(result.error.httpStatus)
        }

    /** La passerelle n'a pas servi les boutiques : ce que le cache garde reste peint. */
    class PublisherShopsUnavailableException(val httpStatus: Int?) : RuntimeException("publisher shops unavailable ($httpStatus)")

    companion object {
        const val NAMESPACE: String = "publisher-shops"
        const val PUBLISHER_NOT_FOUND: String = "PUBLISHER_NOT_FOUND"
        private const val NOT_FOUND = 404
        private const val MINUTE_MILLIS = 60_000L

        /** Frais une minute (l'état Télécharger / Supprimer se relit vite), servable périmé sept jours. */
        val POLICY: CachePolicy = CachePolicy(freshForMillis = MINUTE_MILLIS, keepForMillis = 7 * 24 * 60 * MINUTE_MILLIS)

        /** Ce que la vitrine unique d'un ancien serveur sait d'un créateur : ses décorations de bannière et d'avatar. */
        private val DECORATION_DOMAINS = listOf(AppearancePackDomain.BANNER, AppearancePackDomain.BANNER_FRAME, AppearancePackDomain.AVATAR_RING)
    }
}

/**
 * Le reste de l'app apprend une installation faite depuis un créateur : la vitrine unique et le profil par le même
 * chemin qu'un `pack:installation-updated` ([PackShopRepository.onInstallationUpdated]), la feuille de stickers par
 * une relecture de ses packs installés.
 */
class AppPublisherInstallListener @Inject constructor(
    private val showcase: PackShopRepository,
    private val stickers: StickerPackStore,
) : PublisherInstallListener {
    override suspend fun installed(domain: PackDomain, slug: String, installed: Boolean) {
        if (domain == PackDomain.STICKER) {
            runCatching { stickers.refresh() }
            return
        }
        val wire = domain.wire ?: return
        showcase.onInstallationUpdated(PackInstallationUpdatedEvent(wire, slug, installed = installed), showcase.installationTicket())
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class PublisherShopsModule {
    @Binds
    @IntoSet
    abstract fun bindPublisherShopsAccountCache(impl: PublisherShopsRepository): PerAccountCache

    @Binds
    abstract fun bindPublisherInstallListener(impl: AppPublisherInstallListener): PublisherInstallListener
}
