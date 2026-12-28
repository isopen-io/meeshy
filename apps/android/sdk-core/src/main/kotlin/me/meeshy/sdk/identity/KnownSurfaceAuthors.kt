package me.meeshy.sdk.identity

import android.content.Context
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.hydratingAuthors
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.model.identityRef
import me.meeshy.sdk.model.people
import me.meeshy.sdk.model.servedIdentity
import me.meeshy.sdk.net.api.SurfaceAuthors

/**
 * Les auteurs du fil, des stories et des commentaires complétés depuis le cache de personnes ([KnownPeopleStore]), les
 * inconnus demandés en un lot (#23294, miroir de `SurfaceIdentityHydrator` iOS).
 *
 * Une version que la route d'identités n'a pas pu rafraîchir ne se comble pas avec l'ancienne : la page se relit entière.
 */
class KnownSurfaceAuthors(
    private val store: KnownPeopleStore,
    private val resolver: IdentityRefResolver,
    private val enabled: () -> Boolean,
) : SurfaceAuthors {

    override suspend fun announces(): Boolean = enabled() && store.knowsSomeone()

    override suspend fun completed(posts: List<ApiPost>): List<ApiPost>? =
        known(posts.flatMap { it.people })?.let { lookup -> posts.map { it.hydratingAuthors(lookup) } }

    override suspend fun completedComments(comments: List<ApiPostComment>): List<ApiPostComment>? =
        known(comments.flatMap { it.people })?.let { lookup -> comments.map { it.hydratingAuthors(lookup) } }

    private suspend fun known(people: List<ApiAuthor>): ((String) -> KnownPerson?)? {
        store.remember(people.mapNotNull { it.servedIdentity }.distinctBy { it.id })
        val refs = people.mapNotNull { it.identityRef }.distinctBy { it.id }
        if (refs.isEmpty()) return { null }
        val current = resolver.resolveAll(refs)
        val found = refs.associate { ref ->
            ref.id to store.person(ref.id)?.takeIf { if (current) it.identityVersion != null else it.identityVersion == ref.identityVersion }
        }
        return if (found.values.any { it == null }) null else found::get
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal object KnownSurfaceAuthorsModule {

    /** Le même drapeau que la liste des conversations : `identity_ref` éteint rend les pages d'avant. */
    @Provides
    @Singleton
    fun provideSurfaceAuthors(
        @ApplicationContext context: Context,
        store: KnownPeopleStore,
        resolver: IdentityRefResolver,
    ): SurfaceAuthors = KnownSurfaceAuthors(store, resolver, enabled = { IdentityRefAnnouncement.isEnabled(context) })
}
