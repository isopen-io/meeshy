package me.meeshy.app.sync

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.map
import me.meeshy.app.theme.UiLanguageBootstrap
import me.meeshy.sdk.model.callavailability.CallAvailabilityPillAnnouncements
import me.meeshy.sdk.callavailability.CallAvailabilityNotice
import me.meeshy.sdk.callavailability.CallAvailabilityStore
import me.meeshy.sdk.user.ProfileCacheSource
import me.meeshy.ui.R

/** Une annonce « dispo pour un appel » prête à défiler : [id] la rend unique, [userId] la remplace pour la même personne. */
data class SyncPillCallAvailabilityItem(val id: String, val userId: String, val label: String)

/** Ce que la pastille lit de « dispo pour un appel » : une couture, pour que le ViewModel se teste sans socket. */
interface SyncPillCallAvailabilitySource {
    val announcements: Flow<SyncPillCallAvailabilityItem>

    object None : SyncPillCallAvailabilitySource {
        override val announcements: Flow<SyncPillCallAvailabilityItem> = emptyFlow()
    }
}

/**
 * Les annonces de `call-availability:updated` (avec `announcement`, #18743), app ouverte : « Awa est dispo pour un appel ».
 * La pastille défile et disparaît — jamais persistée, jamais un message de conversation, jamais une notification locale.
 * Rien pour `cleared`. Le nom vient du cache des profils, jamais du réseau — à froid, « Quelqu'un ».
 */
@Singleton
class StoreSyncPillCallAvailabilitySource @Inject constructor(
    store: CallAvailabilityStore,
    @ApplicationContext private val context: Context,
    private val profiles: ProfileCacheSource,
) : SyncPillCallAvailabilitySource {

    override val announcements: Flow<SyncPillCallAvailabilityItem> = store.notices.map { notice ->
        SyncPillCallAvailabilityItem(CallAvailabilityPillAnnouncements.availableId(notice.userId, notice.atMillis), notice.userId, label(notice))
    }

    private suspend fun label(notice: CallAvailabilityNotice): String {
        val texts = UiLanguageBootstrap.localized(context, UiLanguageBootstrap.savedTag(context))
        val name = runCatching { profiles.cached(notice.userId)?.effectiveDisplayName }.getOrNull() ?: texts.getString(R.string.call_availability_someone)
        return texts.getString(R.string.call_availability_pill, name)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SyncPillCallAvailabilityModule {
    @Binds
    fun bindCallAvailabilitySource(impl: StoreSyncPillCallAvailabilitySource): SyncPillCallAvailabilitySource
}
