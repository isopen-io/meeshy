package me.meeshy.app.push

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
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
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch
import me.meeshy.app.push.pipeline.ConversationBanner
import me.meeshy.app.startup.AppInitializer
import me.meeshy.sdk.conversation.EndedMessage
import me.meeshy.sdk.conversation.EndedMessages

/**
 * Un message au bout de sa durée de vie quitte aussi sa bannière (#26334), appareil hors ligne compris : la conversation
 * posée perd ce message sans sonner de nouveau, et s'en va quand elle ne montrait que lui. Sans processus vivant, le push
 * `notification_revoked` de la passerelle la retire ([RevocationPushHandler]).
 */
internal class EndedMessageBannerClearer(
    private val ended: Flow<EndedMessage>,
    private val context: Context,
) : AppInitializer {

    override fun initialize() {
        start(CoroutineScope(SupervisorJob() + Dispatchers.Default))
    }

    fun start(scope: CoroutineScope): Job = scope.launch {
        ended.collect { message -> runCatching { withdraw(message.messageId) } }
    }

    private fun withdraw(messageId: String) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        manager.activeNotifications.orEmpty()
            .filter { it.tag == null && messageId in ConversationBanner.messageIds(it.notification) }
            .forEach { posted ->
                val left = ConversationBanner.of(posted.notification)?.without(messageId)
                when {
                    left != null && left.bubbles.isNotEmpty() -> manager.notify(posted.id, reposted(posted.notification, left))
                    left != null || ConversationBanner.messageIds(posted.notification).last() == messageId -> manager.cancel(posted.id)
                }
            }
    }

    /** La même bannière avec ce qu'il en reste : déjà vue, elle ne sonne ni ne vibre de nouveau. */
    private fun reposted(posted: Notification, left: ConversationBanner): Notification =
        left.applyTo(NotificationCompat.Builder(context, posted))
            .setContentText(left.bubbles.last().message.text)
            .setNumber(maxOf(posted.number - 1, left.bubbles.size))
            .setOnlyAlertOnce(true)
            .build()
}

@Module
@InstallIn(SingletonComponent::class)
internal object EndedMessageBannerClearerModule {
    @Provides
    @IntoSet
    fun clearer(ended: EndedMessages, @ApplicationContext context: Context): AppInitializer =
        EndedMessageBannerClearer(ended.left, context)
}
