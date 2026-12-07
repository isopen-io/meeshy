package me.meeshy.sdk.user

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.model.profile.InCommonMedia
import me.meeshy.sdk.model.profile.InCommonMediaKind
import me.meeshy.sdk.model.profile.UserInCommon
import me.meeshy.sdk.model.profile.UserInCommonParser
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.UserInCommonApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.commitOrWrite

/**
 * « EN COMMUN » (#19414), CACHE-FIRST : la dernière lecture de chaque fiche se range en mémoire (bornée, la plus ancienne
 * sort) et se peint aussitôt, la revalidation arrive derrière sans rien effacer. Un échec ne touche pas ce qui est rangé.
 * Les amis et les médias révèlent un lien : la lecture ne survit pas au compte (un [PerAccountCache] vidé à la fin de
 * session, écrit sous le ticket de [AccountFence]) et ne touche jamais le disque.
 */
@Singleton
class UserInCommonRepository internal constructor(
    private val api: UserInCommonApi,
    private val fence: AccountFence?,
    private val capacity: Int,
) : PerAccountCache {

    @Inject
    constructor(api: UserInCommonApi, fence: AccountFence) : this(api, fence, CAPACITY)

    private val lock = Any()
    private val entries = object : LinkedHashMap<String, UserInCommon>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, UserInCommon>?): Boolean = size > capacity
    }

    /** La dernière lecture rangée de [userId], sans attendre. */
    fun cached(userId: String): UserInCommon? = synchronized(lock) { entries[userId] }

    /** Lit la passerelle ; une lecture réussie remplace ce qui est rangé, un échec le laisse tel quel. */
    suspend fun fetch(userId: String): NetworkResult<UserInCommon> {
        val ticket = fence?.currentTicket()
        return when (val result = apiCall { api.inCommon(userId) }) {
            is NetworkResult.Failure -> result
            is NetworkResult.Success -> {
                val served = UserInCommonParser.parse(userId, result.data)
                fence.commitOrWrite(ticket) { synchronized(lock) { entries[userId] = served } }
                NetworkResult.Success(served)
            }
        }
    }

    /**
     * La page de médias d'un seul [kind] (miroir de `fetchInCommon(mediaKind:)` iOS) : la première page mêle les types,
     * un filtre qu'elle ne couvre pas se demande au serveur. La page ne se range pas : elle complète l'écran ouvert.
     */
    suspend fun fetchMediaPage(userId: String, kind: InCommonMediaKind): NetworkResult<List<InCommonMedia>> =
        when (val result = apiCall { api.inCommon(userId, UserInCommonApi.MEDIA_PART, kind.wire) }) {
            is NetworkResult.Failure -> result
            is NetworkResult.Success -> NetworkResult.Success(
                UserInCommonParser.parse(userId, result.data).media?.shownItems.orEmpty().filter { it.kind == kind },
            )
        }

    override suspend fun clear() = synchronized(lock) { entries.clear() }

    internal companion object {
        const val CAPACITY = 24
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface UserInCommonAccountCacheModule {
    @Binds
    @IntoSet
    fun bindAccountCache(repository: UserInCommonRepository): PerAccountCache
}
