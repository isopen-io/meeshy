package me.meeshy.sdk.post

import dagger.Lazy
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.net.PublicationReads
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocketManager

@Module
@InstallIn(SingletonComponent::class)
internal object PublicationReadsModule {

    /** Paresseux : [PostRepository] est aussi un cache que la fermeture du compte vide, et ces deux-là ferment des comptes. */
    @Provides
    @Singleton
    fun publicationReads(socket: Lazy<SocketManager>, session: Lazy<SessionRepository>, clock: CacheClock): PublicationReads =
        PublicationReads(
            span = { socket.get().liveSpan },
            reader = { session.get().currentUser.value?.let(::publicationReaderOf) },
            nowMillis = clock::nowMillis,
        )
}

/** À qui la passerelle a répondu : le compte et les langues dont il lit. */
internal fun publicationReaderOf(user: MeeshyUser): Any =
    listOf(user.id, user.systemLanguage, user.regionalLanguage, user.customDestinationLanguage)
