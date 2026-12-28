package me.meeshy.sdk.identity

import android.content.Context
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.hydratingSender
import me.meeshy.sdk.model.identityRef
import me.meeshy.sdk.net.api.MessageAuthors

/**
 * Les auteurs des messages complétés depuis le cache de personnes ([KnownPeopleStore]), les inconnus demandés en un lot
 * (#23294, miroir de `SurfaceIdentityHydrator.hydrate(_ messages:)` iOS).
 *
 * Un auteur servi entier n'apprend RIEN au cache : son nom peut être local à la conversation alors que sa version est celle du
 * compte. Une version que la route d'identités n'a pas pu rafraîchir ne se comble pas avec l'ancienne.
 */
class KnownMessageAuthors(
    private val store: KnownPeopleStore,
    private val resolver: IdentityRefResolver,
    private val enabled: () -> Boolean,
) : MessageAuthors {

    override suspend fun announces(): Boolean = enabled() && store.knowsSomeone()

    override suspend fun completed(messages: List<ApiMessage>): List<ApiMessage>? {
        val refs = messages.mapNotNull { it.sender?.identityRef }.distinctBy { it.id }
        if (refs.isEmpty()) return messages
        val isCurrent = resolver.resolveAll(refs)
        val people = refs.mapNotNull { ref ->
            store.person(ref.id)?.takeIf { if (isCurrent) it.identityVersion != null else it.identityVersion == ref.identityVersion }
        }.associateBy { it.id }
        return if (people.size < refs.size) null else messages.map { it.hydratingSender(people::get) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal object KnownMessageAuthorsModule {

    /** Le même drapeau que la liste des conversations et le fil : `identity_ref` éteint rend les pages d'avant. */
    @Provides
    @Singleton
    fun provideMessageAuthors(
        @ApplicationContext context: Context,
        store: KnownPeopleStore,
        resolver: IdentityRefResolver,
    ): MessageAuthors = KnownMessageAuthors(store, resolver, enabled = { IdentityRefAnnouncement.isEnabled(context) })
}
