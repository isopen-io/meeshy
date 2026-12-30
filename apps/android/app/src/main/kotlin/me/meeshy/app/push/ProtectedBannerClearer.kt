package me.meeshy.app.push

import android.app.NotificationManager
import android.content.Context
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.launch
import me.meeshy.app.startup.AppInitializer
import me.meeshy.sdk.lock.ConversationLockStore
import timber.log.Timber

/**
 * Un chat qui reçoit un code retire du tiroir les bannières posées avant lui (iOS `purgeDeliveredBanners`, #26800) : elles
 * portent encore le nom, le visage, le texte et leurs boutons. Une bannière neutre reste. Relu à chaque départ de l'app : le
 * code posé juste avant qu'elle ne meure s'applique aussi.
 */
internal class ProtectedBannerClearer(
    private val locks: ConversationLockStore,
    private val context: Context,
) : AppInitializer {

    override fun initialize() {
        start(CoroutineScope(SupervisorJob() + Dispatchers.Default))
    }

    fun start(scope: CoroutineScope): Job = scope.launch {
        flow { emitAll(locks.lockedConversationIdsFlow) }
            .catch { Timber.w(it, "Conversation locks unreadable, posted banners kept as they are") }
            .collect { protectedIds -> if (protectedIds.isNotEmpty()) runCatching { clear(protectedIds) } }
    }

    private fun clear(protectedIds: Set<String>) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.activeNotifications
            .filter { posted ->
                val extras = posted.notification.extras
                val about = extras.getString(ConversationBannerExtra.ABOUT_KEY) ?: extras.getString(ConversationBannerExtra.KEY)
                about in protectedIds && !extras.getBoolean(ConversationBannerExtra.SEALED_KEY)
            }
            .forEach { manager.cancel(it.tag, it.id) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal object ProtectedBannerClearerModule {
    @Provides
    @IntoSet
    fun clearer(locks: ConversationLockStore, @ApplicationContext context: Context): AppInitializer =
        ProtectedBannerClearer(locks, context)
}
