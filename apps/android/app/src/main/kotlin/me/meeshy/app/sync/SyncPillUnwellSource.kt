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
import me.meeshy.sdk.model.unwell.UnwellPillAnnouncements
import me.meeshy.sdk.unwell.UnwellNotice
import me.meeshy.sdk.unwell.UnwellStore
import me.meeshy.sdk.user.ProfileCacheSource
import me.meeshy.ui.R

/** Une annonce de malaise prête à défiler : [id] la rend unique, [userId] la remplace pour la même personne. */
data class SyncPillUnwellItem(val id: String, val userId: String, val label: String)

/** Ce que la pastille lit de « je ne me sens pas bien » : une couture, pour que le ViewModel se teste sans socket. */
interface SyncPillUnwellSource {
    val announcements: Flow<SyncPillUnwellItem>

    object None : SyncPillUnwellSource {
        override val announcements: Flow<SyncPillUnwellItem> = emptyFlow()
    }
}

/**
 * Les annonces de `unwell:declared` (avec annonce, #18749), app ouverte : « Awa ne se sent pas bien ». La pastille défile
 * et disparaît — jamais persistée, jamais un message de conversation, jamais une notification locale. Rien pour une
 * levée. Le nom vient du cache des profils, jamais du réseau — à froid, « Un Sang ».
 */
@Singleton
class StoreSyncPillUnwellSource @Inject constructor(
    store: UnwellStore,
    @ApplicationContext private val context: Context,
    private val profiles: ProfileCacheSource,
) : SyncPillUnwellSource {

    override val announcements: Flow<SyncPillUnwellItem> = store.notices.map { notice ->
        SyncPillUnwellItem(UnwellPillAnnouncements.declaredId(notice.userId, notice.atMillis), notice.userId, label(notice))
    }

    private suspend fun label(notice: UnwellNotice): String {
        val texts = UiLanguageBootstrap.localized(context, UiLanguageBootstrap.savedTag(context))
        val name = runCatching { profiles.cached(notice.userId)?.effectiveDisplayName }.getOrNull() ?: texts.getString(R.string.unwell_someone)
        return texts.getString(R.string.unwell_pill, name)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SyncPillUnwellModule {
    @Binds
    fun bindUnwellSource(impl: StoreSyncPillUnwellSource): SyncPillUnwellSource
}
