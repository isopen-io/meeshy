package me.meeshy.sdk.identity

import android.content.Context
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import me.meeshy.core.database.dao.KeyedJsonCacheDao
import me.meeshy.sdk.cache.KeyedJsonCache
import me.meeshy.sdk.net.api.IdentityRefConversationListApi
import me.meeshy.sdk.net.api.PersonIdentitiesApi
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.PerAccountCache

/**
 * Le drapeau des annonces d'identités réduites, miroir d'`IdentityRefAnnouncement` iOS : la liste des conversations (#23275),
 * les messages, le fil et les commentaires (#26651). Actif par défaut, la passerelle servant entière la page d'un lecteur dont
 * le budget d'identités est bas (#23289) et le client relisant la page sans l'annonce quand une identité ne se résout pas
 * (#23296). `false` sous la clé [KEY] rend la charge d'avant.
 */
object IdentityRefAnnouncement {
    const val PREFS: String = "meeshy_flags"
    const val KEY: String = "identity_ref"
    const val ENABLED_BY_DEFAULT: Boolean = true

    fun isEnabled(context: Context): Boolean =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY, ENABLED_BY_DEFAULT)
}

@Module
@InstallIn(SingletonComponent::class)
internal object KnownPeopleModule {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Provides
    @Singleton
    fun provideKnownPeopleStore(dao: KeyedJsonCacheDao, fence: AccountFence): KnownPeopleStore =
        KnownPeopleStore(KeyedJsonCache(dao, fence = fence), scope)

    @Provides
    @Singleton
    fun provideIdentityRefResolver(api: PersonIdentitiesApi, store: KnownPeopleStore): IdentityRefResolver =
        IdentityRefResolver(
            fetch = { ids -> api.identities(ids.joinToString(",")).takeIf { it.success }?.data?.people },
            store = store,
            scope = scope,
        )

    @Provides
    @Singleton
    fun provideConversationIdentities(
        @ApplicationContext context: Context,
        store: KnownPeopleStore,
        resolver: IdentityRefResolver,
        listApi: IdentityRefConversationListApi,
    ): ConversationIdentities = KnownPeopleConversationIdentities(
        store = store,
        resolver = resolver,
        taggedListApi = listApi,
        announce = { IdentityRefAnnouncement.isEnabled(context) },
    )

    @Provides
    @Singleton
    fun provideSurfaceIdentities(
        @ApplicationContext context: Context,
        store: KnownPeopleStore,
        resolver: IdentityRefResolver,
    ): SurfaceIdentities = KnownPeopleSurfaceIdentities(
        store = store,
        resolver = resolver,
        announce = { IdentityRefAnnouncement.isEnabled(context) && store.knowsSomeone() },
    )

    /** Le cache de personnes se vide avec le compte ([me.meeshy.sdk.session.SessionTeardown.wipe]). */
    @Provides
    @IntoSet
    fun provideKnownPeopleAccountCache(store: KnownPeopleStore): PerAccountCache = store
}
