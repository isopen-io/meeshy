package me.meeshy.app.push

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.service.notification.StatusBarNotification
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
import me.meeshy.sdk.model.push.PushGrouping
import timber.log.Timber

/**
 * Un chat qui reçoit un code retire du tiroir les bannières posées avant lui (iOS `purgeDeliveredBanners`, #26800) : elles
 * portent encore le nom, le visage, le texte et leurs boutons. Une bannière neutre reste. Relu à chaque départ de l'app : le
 * code posé juste avant qu'elle ne meure s'applique aussi.
 *
 * Chaque bannière se juge chez le compte à qui elle est (#20764) : le code d'un compte ne retire pas celle d'un autre, pour le
 * même chat. Une bannière qui ne nomme personne part dès qu'un compte a verrouillé son chat.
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
            .collect { runCatching(::clear) }
    }

    private fun clear() {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.activeNotifications
            .filterNot { it.notification.extras.getBoolean(ConversationBannerExtra.SEALED_KEY) || it.isGroupSummary() }
            .filter(::isProtected)
            .forEach { manager.cancel(it.tag, it.id) }
    }

    private fun isProtected(posted: StatusBarNotification): Boolean {
        val account = posted.notification.extras.getString(ConversationBannerExtra.ACCOUNT_KEY)
        return conversationOf(posted)?.let(locks.forAccount(account)::isLocked) ?: false
    }

    /**
     * Une bannière d'avant #26800 ne porte pas [ConversationBannerExtra.ABOUT_KEY] : son groupe dit son chat, ou l'étiquette
     * que FCM lui a mise. Sans groupe (« Regrouper » coupé), une réaction ou un appel manqué d'alors ne se reconnaît pas.
     */
    private fun conversationOf(posted: StatusBarNotification): String? {
        val extras = posted.notification.extras
        return extras.getString(ConversationBannerExtra.ABOUT_KEY)
            ?: extras.getString(ConversationBannerExtra.KEY)
            ?: PushGrouping.conversationOf(posted.notification.group)
            ?: posted.tag
    }

    /** Il ne dit rien, et Android retirerait avec lui les bannières neutres du groupe. */
    private fun StatusBarNotification.isGroupSummary(): Boolean =
        (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0
}

@Module
@InstallIn(SingletonComponent::class)
internal object ProtectedBannerClearerModule {
    @Provides
    @IntoSet
    fun clearer(locks: ConversationLockStore, @ApplicationContext context: Context): AppInitializer =
        ProtectedBannerClearer(locks, context)
}
