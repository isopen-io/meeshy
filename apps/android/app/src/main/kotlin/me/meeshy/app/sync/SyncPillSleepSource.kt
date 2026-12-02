package me.meeshy.app.sync

import android.content.Context
import android.text.format.DateFormat
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.map
import me.meeshy.app.theme.UiLanguageBootstrap
import me.meeshy.sdk.model.sleep.SleepPillAnnouncements
import me.meeshy.sdk.model.sleep.SleepPresentation
import me.meeshy.sdk.sleep.SleepNotice
import me.meeshy.sdk.sleep.SleepStore
import me.meeshy.sdk.user.ProfileCacheSource
import me.meeshy.ui.R

/** Une annonce de réveil prête à défiler : [id] la rend unique, [userId] la remplace pour la même personne. */
data class SyncPillSleepItem(val id: String, val userId: String, val label: String)

/** Ce que la pastille lit du sommeil : une couture, pour que le ViewModel se teste sans socket. */
interface SyncPillSleepSource {
    val announcements: Flow<SyncPillSleepItem>

    /** Rien : aperçus et tests qui ne le regardent pas. */
    object None : SyncPillSleepSource {
        override val announcements: Flow<SyncPillSleepItem> = emptyFlow()
    }
}

/**
 * Les annonces `woke` de `sleep:updated` (#18740), qui n'arrivent que quand je suis en conversation avec le Proche, au
 * plus une par nuit — aucun push, jamais un message de conversation, jamais une notification locale. « Awa : réveil à
 * 7:05 », tournure NON genrée ; le nom vient du cache des profils, jamais du réseau — à froid, « Un Proche ».
 */
@Singleton
class StoreSyncPillSleepSource @Inject constructor(
    store: SleepStore,
    @ApplicationContext private val context: Context,
    private val profiles: ProfileCacheSource,
) : SyncPillSleepSource {

    override val announcements: Flow<SyncPillSleepItem> = store.notices.map { notice ->
        SyncPillSleepItem(SleepPillAnnouncements.idOf(notice.userId, notice.announcement), notice.userId, label(notice))
    }

    private suspend fun label(notice: SleepNotice): String {
        val texts = UiLanguageBootstrap.localized(context, UiLanguageBootstrap.savedTag(context))
        val locale = texts.resources.configuration.locales[0]
        val pattern = runCatching { DateFormat.getBestDateTimePattern(locale, if (DateFormat.is24HourFormat(context)) "Hm" else "hm") }.getOrNull()
        val clock = SleepPresentation.sinceClock(notice.state.sinceMillis, ZoneId.systemDefault(), locale, pattern)
        val name = runCatching { profiles.cached(notice.userId)?.effectiveDisplayName }.getOrNull()
            ?: return texts.getString(R.string.sleep_pill_woke_someone, clock)
        return texts.getString(R.string.sleep_pill_woke, name, clock)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SyncPillSleepModule {
    @Binds
    fun bindSleepSource(impl: StoreSyncPillSleepSource): SyncPillSleepSource
}
