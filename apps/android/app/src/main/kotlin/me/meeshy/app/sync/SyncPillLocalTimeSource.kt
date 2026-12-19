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
import me.meeshy.sdk.localtime.LocalTimeNotice
import me.meeshy.sdk.localtime.LocalTimeStore
import me.meeshy.sdk.model.localtime.LocalTimePillAnnouncements
import me.meeshy.sdk.model.localtime.LocalTimePresentation
import me.meeshy.sdk.user.ProfileCacheSource
import me.meeshy.ui.R

/** Une annonce d'heure locale prête à défiler : [id] la rend unique, [userId] la remplace pour la même personne. */
data class SyncPillLocalTimeItem(val id: String, val userId: String, val label: String)

/** Ce que la pastille lit de l'heure locale : une couture, pour que le ViewModel se teste sans socket. */
interface SyncPillLocalTimeSource {
    val announcements: Flow<SyncPillLocalTimeItem>

    /** Rien : aperçus et tests qui ne le regardent pas. */
    object None : SyncPillLocalTimeSource {
        override val announcements: Flow<SyncPillLocalTimeItem> = emptyFlow()
    }
}

/**
 * Les annonces de `local-time:updated` (#18739), qui n'arrivent que quand je suis en conversation avec l'Ami — aucun
 * push, jamais un message de conversation. « Awa est maintenant à l'heure de Tokyo » : la ville est le dernier segment
 * du fuseau, le nom vient du cache des profils, jamais du réseau — à froid, « Un Ami ».
 */
@Singleton
class StoreSyncPillLocalTimeSource @Inject constructor(
    store: LocalTimeStore,
    @ApplicationContext private val context: Context,
    private val profiles: ProfileCacheSource,
) : SyncPillLocalTimeSource {

    override val announcements: Flow<SyncPillLocalTimeItem> = store.notices.map { notice ->
        SyncPillLocalTimeItem(LocalTimePillAnnouncements.idOf(notice.userId, notice.timeZone, notice.announcement), notice.userId, label(notice))
    }

    private suspend fun label(notice: LocalTimeNotice): String {
        val texts = UiLanguageBootstrap.localized(context, UiLanguageBootstrap.savedTag(context))
        val city = LocalTimePresentation.city(notice.timeZone)
        val name = runCatching { profiles.cached(notice.userId)?.effectiveDisplayName }.getOrNull()
            ?: return texts.getString(R.string.local_time_pill_changed_someone, city)
        return texts.getString(R.string.local_time_pill_changed, name, city)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SyncPillLocalTimeModule {
    @Binds
    fun bindLocalTimeSource(impl: StoreSyncPillLocalTimeSource): SyncPillLocalTimeSource
}
