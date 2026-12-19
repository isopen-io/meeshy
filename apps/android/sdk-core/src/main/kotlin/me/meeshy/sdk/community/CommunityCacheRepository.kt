package me.meeshy.sdk.community

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import me.meeshy.core.database.dao.KeyedJsonCacheDao
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CachePolicy
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.KeyedJsonCache
import me.meeshy.sdk.cache.KeyedJsonCacheSource
import me.meeshy.sdk.cache.SystemCacheClock
import me.meeshy.sdk.model.ApiCommunity
import me.meeshy.sdk.model.ApiCommunityMember
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.CommunityDeletedEvent
import me.meeshy.sdk.model.CommunityJoinRequestDecidedEvent
import me.meeshy.sdk.model.CommunityMemberChange
import me.meeshy.sdk.model.CommunityPaging
import me.meeshy.sdk.model.CommunityUpdatedEvent
import me.meeshy.sdk.model.applying
import me.meeshy.sdk.model.applyingMember
import me.meeshy.sdk.model.withoutCommunity
import me.meeshy.sdk.model.ContentFetchFailure
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.toContentFetchFailure
import me.meeshy.sdk.post.UserPostsCacheRepository
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket

/**
 * Lecture cache-first (stale-while-revalidate) des communautés : la liste (page 0), la fiche, les
 * membres (page 0) et les channels. Chaque flux sert le disque d'abord — `Fresh`, `Stale` ou `Syncing`
 * — et ne rend `Empty` qu'à froid ; un échec réseau garde le cache, l'écran reste utilisable hors ligne.
 */
@Singleton
class CommunityCacheRepository(
    private val repository: CommunityRepository,
    private val cache: KeyedJsonCache,
    private val clock: CacheClock,
    private val posts: UserPostsCacheRepository,
) {
    @Inject
    constructor(repository: CommunityRepository, dao: KeyedJsonCacheDao, fence: AccountFence, posts: UserPostsCacheRepository) :
        this(repository, KeyedJsonCache(dao, fence = fence), SystemCacheClock, posts)

    fun list(onError: (Throwable) -> Unit = {}): Flow<CacheResult<List<ApiCommunity>>> =
        listSource().results(CachePolicy.Communities, clock, onError)

    fun detail(communityId: String, onError: (Throwable) -> Unit = {}): Flow<CacheResult<ApiCommunity>> =
        detailSource(communityId).results(CachePolicy.Communities, clock, onError)

    fun members(communityId: String, onError: (Throwable) -> Unit = {}): Flow<CacheResult<List<ApiCommunityMember>>> =
        membersSource(communityId).results(CachePolicy.Participants, clock, onError)

    fun channels(communityId: String, onError: (Throwable) -> Unit = {}): Flow<CacheResult<List<ApiConversation>>> =
        channelsSource(communityId).results(CachePolicy.Communities, clock, onError)

    /**
     * Relit le réseau et réécrit le disque — le flux correspondant se ré-émet. Vrai si la relecture a
     * abouti ; un échec garde le cache tel quel (tirer pour rafraîchir, ou réconcilier après une mutation).
     */
    suspend fun refreshList(): Boolean = revalidating(listSource())

    suspend fun refreshDetail(communityId: String): Boolean = revalidating(detailSource(communityId))

    suspend fun refreshMembers(communityId: String): Boolean = revalidating(membersSource(communityId))

    suspend fun refreshChannels(communityId: String): Boolean = revalidating(channelsSource(communityId))

    /**
     * `community:updated` (#18439) réécrit la fiche et la ligne de la première page DÉJÀ tenues, sans
     * relance réseau ni rajeunissement de l'instant de lecture : les flux ouverts (liste, détail)
     * se ré-émettent d'eux-mêmes. Une communauté que l'appareil ne tient pas n'est pas créée, et un
     * événement plus ancien que la copie ne la recule pas ([applying]).
     */
    suspend fun applyUpdate(event: CommunityUpdatedEvent) {
        val ticket = cache.ticket()
        val detail = ApiCommunity.serializer()
        cache.get(DETAIL_NAMESPACE, event.communityId, detail)?.value?.applying(event)?.let { next ->
            cache.update(DETAIL_NAMESPACE, event.communityId, detail, ticket) { next }
        }
        val page = ListSerializer(ApiCommunity.serializer())
        cache.get(LIST_NAMESPACE, FIRST_PAGE, page)?.value?.applying(event)?.let { next ->
            cache.update(LIST_NAMESPACE, FIRST_PAGE, page, ticket) { next }
        }
    }

    /**
     * `community:member-joined` / `-left` / `-role-updated` (#18768, web `community-member-live.ts`) :
     * l'effectif se recopie sur la fiche et la ligne de la première page DÉJÀ tenues, et la ligne de
     * la personne y suit son rôle — c'est d'elle que le lecteur tient ses droits d'écran. La liste
     * des membres tenue suit un départ ou un rôle sans réseau ; une ENTRÉE la fait relire (la charge
     * ne porte pas le profil, et la relecture repasse par les gardes de la passerelle).
     *
     * Le LECTEUR qui entre ou sort relit sa liste de communautés. Sorti d'une communauté PRIVÉE, il
     * n'en garde ni les membres, ni les channels, ni les publications : la passerelle ne les lui servirait plus.
     */
    suspend fun applyMemberChange(change: CommunityMemberChange, viewerId: String?) {
        val ticket = cache.ticket()
        val detail = ApiCommunity.serializer()
        val heldDetail = cache.get(DETAIL_NAMESPACE, change.communityId, detail)?.value
        heldDetail?.applying(change, viewerId)?.let { next ->
            cache.update(DETAIL_NAMESPACE, change.communityId, detail, ticket) { next }
        }
        val page = ListSerializer(ApiCommunity.serializer())
        val heldPage = cache.get(LIST_NAMESPACE, FIRST_PAGE, page)?.value
        heldPage?.applying(change, viewerId)?.let { next ->
            cache.update(LIST_NAMESPACE, FIRST_PAGE, page, ticket) { next }
        }
        val viewerLeftPrivate = change.userId == viewerId && change.hasLeft &&
            (heldDetail ?: heldPage?.firstOrNull { it.id == change.communityId })?.isPrivate != false
        if (viewerLeftPrivate) {
            cache.clear(MEMBERS_NAMESPACE, change.communityId)
            cache.clear(CHANNELS_NAMESPACE, change.communityId)
            posts.forgetCommunity(change.communityId)
        } else {
            applyToMembers(change, ticket)
        }
        if (change.userId == viewerId && change.kind != CommunityMemberChange.Kind.ROLE_UPDATED) revalidating(listSource())
    }

    private suspend fun applyToMembers(change: CommunityMemberChange, ticket: AccountTicket?) {
        val members = ListSerializer(ApiCommunityMember.serializer())
        val held = cache.get(MEMBERS_NAMESPACE, change.communityId, members)?.value ?: return
        val next = held.applyingMember(change)
        when {
            next != null -> cache.update(MEMBERS_NAMESPACE, change.communityId, members, ticket) { next }
            change.kind == CommunityMemberChange.Kind.JOINED -> revalidating(membersSource(change.communityId))
        }
    }

    /**
     * `community:deleted` (#19592, web `community-deleted-live.ts`) : la communauté sort de la première
     * page tenue, sans relance réseau, et sa fiche, ses membres et ses channels sont oubliés. Un écran
     * qui la REGARDE repart à froid : il relit, la passerelle rend 404, et l'écran dessine le refus
     * qu'il sait déjà dessiner — au lieu de garder actionnable une communauté qui n'existe plus.
     */
    suspend fun applyDeleted(event: CommunityDeletedEvent) {
        val communityId = event.disappearedId ?: return
        val ticket = cache.ticket()
        val page = ListSerializer(ApiCommunity.serializer())
        cache.get(LIST_NAMESPACE, FIRST_PAGE, page)?.value?.withoutCommunity(communityId)?.let { next ->
            cache.update(LIST_NAMESPACE, FIRST_PAGE, page, ticket) { next }
        }
        forget(communityId)
    }

    /**
     * `community:join-request-decided` (#19949, web `applyCommunityJoinRequestDecidedEvent`) : la fiche
     * DÉJÀ tenue passe de « Demande envoyée » à « Demande refusée » avec la date de la charge, sans
     * relecture ni rajeunir l'instant de lecture. Une communauté que l'appareil ne tient pas n'y est
     * pas posée.
     */
    suspend fun applyJoinRequestDecided(event: CommunityJoinRequestDecidedEvent) {
        val ticket = cache.ticket()
        val detail = ApiCommunity.serializer()
        cache.get(DETAIL_NAMESPACE, event.communityId, detail)?.value?.applying(event)?.let { next ->
            cache.update(DETAIL_NAMESPACE, event.communityId, detail, ticket) { next }
        }
    }

    /**
     * Efface la fiche, les membres, les channels et les publications d'une communauté (retrait, sortie,
     * suppression, refus de lecture) : rien d'elle ne reste lisible hors ligne (#22353).
     */
    suspend fun forget(communityId: String) {
        cache.clear(DETAIL_NAMESPACE, communityId)
        cache.clear(MEMBERS_NAMESPACE, communityId)
        cache.clear(CHANNELS_NAMESPACE, communityId)
        posts.forgetCommunity(communityId)
    }

    /** La frontière de compte : rien d'un compte ne survit chez le suivant. */
    suspend fun clearAll() {
        listOf(LIST_NAMESPACE, DETAIL_NAMESPACE, MEMBERS_NAMESPACE, CHANNELS_NAMESPACE).forEach { cache.clearNamespace(it) }
    }

    private fun listSource() =
        source(LIST_NAMESPACE, FIRST_PAGE, ListSerializer(ApiCommunity.serializer())) {
            repository.list(offset = 0, limit = PAGE_SIZE).orThrow()
        }

    private fun detailSource(communityId: String) =
        source(DETAIL_NAMESPACE, communityId, ApiCommunity.serializer()) {
            repository.get(communityId).orThrow()
        }

    private fun membersSource(communityId: String) =
        source(MEMBERS_NAMESPACE, communityId, ListSerializer(ApiCommunityMember.serializer())) {
            repository.getMembers(communityId, offset = 0, limit = MEMBERS_PAGE_SIZE).orThrow()
        }

    private fun channelsSource(communityId: String) =
        source(CHANNELS_NAMESPACE, communityId, ListSerializer(ApiConversation.serializer())) {
            repository.getConversations(communityId, offset = 0, limit = CommunityPaging.CHANNEL_PAGE_SIZE).orThrow()
        }

    private suspend fun revalidating(source: KeyedJsonCacheSource<*>): Boolean =
        try {
            source.revalidate()
            true
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            false
        }

    private fun <T> source(
        namespace: String,
        key: String,
        serializer: KSerializer<T>,
        fetch: suspend () -> T,
    ) = KeyedJsonCacheSource(cache, namespace, key, serializer, fetch)

    private fun <T> NetworkResult<T>.orThrow(): T = when (this) {
        is NetworkResult.Success -> data
        is NetworkResult.Failure -> throw error.toCommunityFetchException()
    }


    private companion object {
        const val LIST_NAMESPACE = "community:list"
        const val DETAIL_NAMESPACE = "community:detail"
        const val MEMBERS_NAMESPACE = "community:members"
        const val CHANNELS_NAMESPACE = "community:channels"
        const val FIRST_PAGE = "page0"
        const val PAGE_SIZE = 20
        const val MEMBERS_PAGE_SIZE = 30
    }
}

/**
 * Un refus de la passerelle sur une lecture de communauté ; [failure] dit sa CAUSE (refusée,
 * absente, réseau, serveur), que [httpStatus] seul ne dit pas : une requête qui n'est pas arrivée
 * n'a pas de statut, et ce n'est pas une panne du serveur.
 */
class CommunityFetchException(
    message: String,
    val httpStatus: Int? = null,
    val failure: ContentFetchFailure = httpStatus?.let(ContentFetchFailure::fromHttpStatus) ?: ContentFetchFailure.SERVER,
) : RuntimeException(message)

fun ApiError.toCommunityFetchException(): CommunityFetchException =
    CommunityFetchException(message, httpStatus, toContentFetchFailure())
